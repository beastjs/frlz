import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { errorCode, setup, signUp, type Test, type TestAs } from "../test/helpers.testing";
import { hashtagCount } from "./counters";
import type { PostView } from "./types";

const SITE = "https://test-deployment.convex.site";

// Fake R2 credentials and image secret: signing is local HMAC work, nothing leaves the test.
beforeEach(() => {
  vi.stubEnv("R2_BUCKET", "test-bucket");
  vi.stubEnv("R2_ENDPOINT", "https://test-account.r2.cloudflarestorage.com");
  vi.stubEnv("R2_ACCESS_KEY_ID", "test-access-key");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-key");
  vi.stubEnv("CONVEX_SITE_URL", SITE);
  vi.stubEnv("IMAGE_URL_SECRET", "test-image-url-secret");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function uploadImage(as: TestAs): Promise<Id<"media_assets">> {
  const { assetId } = await as.mutation(api.media.createImageUploadUrl, { contentType: "image/jpeg", size: 1000 });
  await as.mutation(api.media.confirmImageUpload, { assetId });
  return assetId;
}

async function follow(t: Test, followerId: Id<"users">, followingId: Id<"users">): Promise<void> {
  await t.run((ctx) => ctx.db.insert("follows", { followerId, followingId, createdAt: Date.now() }));
}

/** How many live posts use `tag` (the sharded counter), and whether the tag has its row. */
async function tag(t: Test, name: string): Promise<{ count: number; row: boolean }> {
  return await t.run(async (ctx) => ({
    count: await hashtagCount(ctx, name),
    row:
      (await ctx.db
        .query("hashtags")
        .withIndex("by_tag", (q) => q.eq("tag", name))
        .unique()) !== null,
  }));
}

async function textPost(as: TestAs, text: string, visibility: "public" | "followers" | "private" = "public") {
  return await as.mutation(api.posts.create, { type: "text", text, visibility });
}

/** The pages of `userId`'s posts `as` sees, all of them, newest first. */
async function listAll(as: TestAs | Test, userId: Id<"users">): Promise<PostView[]> {
  const posts: PostView[] = [];
  let cursor: string | null = null;
  for (;;) {
    const result: { page: PostView[]; isDone: boolean; continueCursor: string } = await as.query(api.posts.listByAuthor, { userId, paginationOpts: { numItems: 2, cursor } });
    posts.push(...result.page);
    if (result.isDone) return posts;
    cursor = result.continueCursor;
  }
}

describe("posts.create", () => {
  test("a text post reads back as a PostView", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const postId = await textPost(ana.as, "  Hello there  ");
    const view = await ana.as.query(api.posts.get, { postId });
    expect(view).toMatchObject({
      postId,
      type: "text",
      text: "Hello there",
      visibility: "public",
      status: "published",
      editedAt: null,
      media: [],
      counts: { reactions: 0, comments: 0, reposts: 0 },
      bookmarked: false,
      author: { userId: ana.userId, username: "ana", isSelf: true },
    });
    expect(view?.viewerReaction).toBeUndefined();
    expect(Object.keys(view?.author ?? {}).sort()).toEqual(
      ["avatarUrl", "coverUrl", "displayName", "isPrivate", "isSelf", "userId", "username", "verified"].sort(),
    );
  });

  test("2,001-char text rejected", async () => {
    const t = setup();
    const { as } = await signUp(t, "ana");
    expect(await errorCode(textPost(as, "x".repeat(2001)))).toBe("VALIDATION");
    await textPost(as, "x".repeat(2000));
    // Characters, not UTF-16 units: 2,000 emoji fit.
    await textPost(as, "😀".repeat(2000));
    expect(await errorCode(textPost(as, "😀".repeat(2001)))).toBe("VALIDATION");
  });

  test("a text post needs text; image posts need their images", async () => {
    const t = setup();
    const { as } = await signUp(t, "ana");
    const images = [];
    for (let i = 0; i < 11; i++) images.push(await uploadImage(as));
    const create = (type: "text" | "image" | "carousel", mediaIds: Id<"media_assets">[], text?: string) =>
      as.mutation(api.posts.create, { type, mediaIds, visibility: "public", ...(text === undefined ? {} : { text }) });
    expect(await errorCode(create("text", []))).toBe("VALIDATION");
    expect(await errorCode(create("text", [], "   "))).toBe("VALIDATION");
    expect(await errorCode(create("text", [images[0]], "hi"))).toBe("VALIDATION");
    expect(await errorCode(create("image", []))).toBe("VALIDATION");
    expect(await errorCode(create("image", images.slice(0, 2)))).toBe("VALIDATION");
    expect(await errorCode(create("carousel", images.slice(0, 1)))).toBe("VALIDATION");
    expect(await errorCode(create("carousel", images.slice(0, 11)))).toBe("VALIDATION");
    expect(await errorCode(create("carousel", [images[0], images[0]]))).toBe("VALIDATION");
    // A video needs its upload (media/video.test.ts); live announcements and replays come from their own flow.
    for (const type of ["video", "live_announcement", "replay"] as const) {
      expect(await errorCode(as.mutation(api.posts.create, { type, text: "hi", visibility: "public" }))).toBe("VALIDATION");
    }
    expect(await t.run((ctx) => ctx.db.query("posts").collect())).toEqual([]);

    const imagePost = await create("image", [images[0]]);
    const carousel = await create("carousel", images.slice(1, 11), "Ten of them");
    expect((await as.query(api.posts.get, { postId: imagePost }))?.media).toHaveLength(1);
    const view = await as.query(api.posts.get, { postId: carousel });
    expect(view?.media.map((m) => m.assetId)).toEqual(images.slice(1, 11));
  });

  test("media must belong to author", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const bens = await uploadImage(ben.as);
    expect(
      await errorCode(ana.as.mutation(api.posts.create, { type: "image", mediaIds: [bens], visibility: "public" })),
    ).toBe("FORBIDDEN");
    const anas = await uploadImage(ana.as);
    expect(
      await errorCode(
        ana.as.mutation(api.posts.create, { type: "carousel", mediaIds: [anas, bens], visibility: "public" }),
      ),
    ).toBe("FORBIDDEN");
    expect(await t.run((ctx) => ctx.db.query("posts").collect())).toEqual([]);
  });

  test("an image can be in one post only, and not your avatar or cover", async () => {
    const t = setup();
    const { as } = await signUp(t, "ana");
    const image = await uploadImage(as);
    await as.mutation(api.posts.create, { type: "image", mediaIds: [image], visibility: "public" });
    expect(await errorCode(as.mutation(api.posts.create, { type: "image", mediaIds: [image], visibility: "public" }))).toBe(
      "VALIDATION",
    );
    const avatar = await uploadImage(as);
    await as.mutation(api.users.updateMe, { avatarAssetId: avatar });
    expect(await errorCode(as.mutation(api.posts.create, { type: "image", mediaIds: [avatar], visibility: "public" }))).toBe(
      "VALIDATION",
    );
  });

  test("an unconfirmed upload is rejected", async () => {
    const t = setup();
    const { as } = await signUp(t, "ana");
    const { assetId } = await as.mutation(api.media.createImageUploadUrl, { contentType: "image/png", size: 10 });
    expect(await errorCode(as.mutation(api.posts.create, { type: "image", mediaIds: [assetId], visibility: "public" }))).toBe(
      "VALIDATION",
    );
  });

  test("needs an active account with a username", async () => {
    const t = setup();
    expect(await errorCode(t.mutation(api.posts.create, { type: "text", text: "hi", visibility: "public" }))).toBe(
      "UNAUTHENTICATED",
    );
    const fresh = await signUp(t, "fresh", { claim: false });
    expect(await errorCode(textPost(fresh.as, "hi"))).toBe("VALIDATION");
    const ana = await signUp(t, "ana");
    await t.run((ctx) => ctx.db.patch("users", ana.userId, { status: "suspended" }));
    expect(await errorCode(textPost(ana.as, "hi"))).toBe("ACCOUNT_SUSPENDED");
  });

  test("records hashtags and the mentioned accounts that exist", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const postId = await textPost(ana.as, "#Coffee with @Ben and @nobody_here #coffee #sunrise, @ana");
    const tags = await t.run((ctx) => ctx.db.query("post_hashtags").collect());
    expect(tags.map((row) => row.tag).sort()).toEqual(["coffee", "sunrise"]);
    expect(tags.every((row) => row.postId === postId)).toBe(true);
    expect(await tag(t, "coffee")).toEqual({ count: 1, row: true });
    expect(await tag(t, "sunrise")).toEqual({ count: 1, row: true });
    expect(await tag(t, "never")).toEqual({ count: 0, row: false });
    const mentions = await t.run((ctx) => ctx.db.query("mentions").collect());
    expect(mentions).toEqual([expect.objectContaining({ userId: ben.userId, postId, authorId: ana.userId })]);

    await textPost(ben.as, "More #coffee");
    expect(await tag(t, "coffee")).toEqual({ count: 2, row: true });
    // One row per tag, however many posts use it.
    expect((await t.run((ctx) => ctx.db.query("hashtags").collect())).map((row) => row.tag).sort()).toEqual(["coffee", "sunrise"]);
  });
});

describe("posts.get", () => {
  test("followers post hidden from stranger", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const stranger = await signUp(t, "stranger");
    const fan = await signUp(t, "fan");
    await follow(t, fan.userId, ana.userId);
    const postId = await textPost(ana.as, "Just for you", "followers");
    expect(await stranger.as.query(api.posts.get, { postId })).toBeNull();
    expect(await t.query(api.posts.get, { postId })).toBeNull();
    expect((await fan.as.query(api.posts.get, { postId }))?.text).toBe("Just for you");
    expect((await ana.as.query(api.posts.get, { postId }))?.text).toBe("Just for you");
  });

  test("a blocked viewer gets null, exactly as for a missing post", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const postId = await textPost(ana.as, "Public");
    await ana.as.mutation(api.blocks.block, { userId: ben.userId });
    expect(await ben.as.query(api.posts.get, { postId })).toBeNull();
    // Blocking works both ways: the blocker doesn't see the blocked user's posts either.
    const bens = await textPost(ben.as, "Mine");
    expect(await ana.as.query(api.posts.get, { postId: bens })).toBeNull();
  });

  test("removed post returns null", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const postId = await textPost(ana.as, "Soon gone");
    await t.run((ctx) => ctx.db.patch("posts", postId, { status: "removed" }));
    expect(await ana.as.query(api.posts.get, { postId })).toBeNull();
    expect(await ben.as.query(api.posts.get, { postId })).toBeNull();
    const deleted = await textPost(ana.as, "Deleted");
    await ana.as.mutation(api.posts.remove, { postId: deleted });
    expect(await ana.as.query(api.posts.get, { postId: deleted })).toBeNull();
    expect(await ben.as.query(api.posts.get, { postId: deleted })).toBeNull();
  });

  test("a malformed or unknown id is null, not an error", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const postId = await textPost(ana.as, "x");
    await t.run((ctx) => ctx.db.delete("posts", postId));
    expect(await t.query(api.posts.get, { postId })).toBeNull();
    expect(await t.query(api.posts.get, { postId: "not-an-id" })).toBeNull();
  });
});

describe("post images", () => {
  async function imagePost(as: TestAs, visibility: "public" | "followers" | "private") {
    const assetId = await uploadImage(as);
    const postId = await as.mutation(api.posts.create, { type: "image", mediaIds: [assetId], visibility });
    return { assetId, postId };
  }

  test("post image without token → 404; with token → 302", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const { assetId, postId } = await imagePost(ana.as, "public");
    const url = (await t.query(api.posts.get, { postId }))?.media[0]?.url;
    expect(url).toMatch(new RegExp(`^${SITE}/img/${assetId}\\?t=[0-9a-f]{64}$`));
    const path = url!.slice(SITE.length);

    const withToken = await t.fetch(path, { method: "GET" });
    expect(withToken.status).toBe(302);
    expect(withToken.headers.get("Location")).toMatch(/^https:\/\/test-bucket\./);

    for (const bad of [`/img/${assetId}`, `/img/${assetId}?t=`, `/img/${assetId}?t=${"0".repeat(64)}`, `${path}0`]) {
      const response = await t.fetch(bad, { method: "GET" });
      expect(response.status, bad).toBe(404);
      expect(response.headers.get("Location"), bad).toBeNull();
    }
  });

  test("a token is for one image only", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const first = await imagePost(ana.as, "public");
    const second = await imagePost(ana.as, "public");
    const firstUrl = (await t.query(api.posts.get, { postId: first.postId }))!.media[0].url!;
    const token = new URL(firstUrl).searchParams.get("t");
    const response = await t.fetch(`/img/${second.assetId}?t=${token}`, { method: "GET" });
    expect(response.status).toBe(404);
  });

  test("a share image is available only while the post and account are public", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const { postId, assetId } = await imagePost(ana.as, "public");
    const path = `/img/${assetId}?share=1`;
    expect(await t.query(internal.posts.share.card, { postId })).toMatchObject({ card: { picture: { kind: "image", url: SITE + path } } });
    const image = await t.fetch(path, { method: "GET" });
    expect(image.status).toBe(302);
    expect(image.headers.get("Cache-Control")).toBe("no-store");

    await ana.as.mutation(api.settings.update, { isPrivate: true });
    expect(await ana.as.query(api.posts.getShareMetadata, { postId })).toBeNull();
    expect((await t.fetch(path, { method: "GET" })).status).toBe(404);
    await ana.as.mutation(api.settings.update, { isPrivate: false });
    await ana.as.mutation(api.posts.update, { postId, visibility: "followers" });
    expect(await ana.as.query(api.posts.getShareMetadata, { postId })).toBeNull();
    expect((await t.fetch(path, { method: "GET" })).status).toBe(404);
  });

  test("a stranger never gets a followers-only post's image URL", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const stranger = await signUp(t, "stranger");
    const fan = await signUp(t, "fan");
    await follow(t, fan.userId, ana.userId);
    const { postId } = await imagePost(ana.as, "followers");
    expect(await stranger.as.query(api.posts.get, { postId })).toBeNull();
    expect(await listAll(stranger.as, ana.userId)).toEqual([]);
    expect((await fan.as.query(api.posts.get, { postId }))?.media[0]?.url).toMatch(/\?t=/);
  });

  test("a deleted post's images stop serving", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const { postId } = await imagePost(ana.as, "public");
    const url = (await t.query(api.posts.get, { postId }))!.media[0].url!;
    await ana.as.mutation(api.posts.remove, { postId });
    expect((await t.fetch(url.slice(SITE.length), { method: "GET" })).status).toBe(404);
  });

  test("avatars stay on the public route", async () => {
    const t = setup();
    const { as } = await signUp(t, "ana");
    const avatarAssetId = await uploadImage(as);
    await as.mutation(api.users.updateMe, { avatarAssetId });
    const response = await t.fetch(`/img/${avatarAssetId}`, { method: "GET" });
    expect(response.status).toBe(302);
  });

  test("without IMAGE_URL_SECRET post images have no URL and the route refuses them", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const { assetId, postId } = await imagePost(ana.as, "public");
    const url = (await t.query(api.posts.get, { postId }))!.media[0].url!;
    vi.stubEnv("IMAGE_URL_SECRET", "");
    expect((await t.query(api.posts.get, { postId }))?.media[0]?.url).toBeNull();
    expect((await t.fetch(url.slice(SITE.length), { method: "GET" })).status).toBe(404);
    expect((await t.fetch(`/img/${assetId}`, { method: "GET" })).status).toBe(404);
  });
});

test("link preview results follow the post's current link and audience", async () => {
  vi.useFakeTimers();
  try {
    const t = setup();
    const ana = await signUp(t, "ana");
    const href = "https://example.com/story";
    const postId = await textPost(ana.as, `Read this ${href}`);
    const shouldFetch = () => t.query(internal.posts.linkPreviews.shouldFetch, { postId, href });
    const preview = { href, title: "Example story", description: "A preview" };
    expect(await shouldFetch()).toBe(true);
    await t.mutation(internal.posts.linkPreviews.save, { postId, preview });
    expect((await t.query(api.posts.get, { postId }))?.linkPreview).toEqual({ ...preview, imageUrl: null });
    expect(await shouldFetch()).toBe(false);

    await ana.as.mutation(api.posts.update, { postId, text: "Here is https://example.org/next" });
    await t.mutation(internal.posts.linkPreviews.save, { postId, preview });
    expect((await t.query(api.posts.get, { postId }))?.linkPreview).toBeUndefined();
    const next = { postId, href: "https://example.org/next" };
    expect(await t.query(internal.posts.linkPreviews.shouldFetch, next)).toBe(true);
    await ana.as.mutation(api.posts.update, { postId, visibility: "private" });
    expect(await t.query(internal.posts.linkPreviews.shouldFetch, next)).toBe(false);
    expect(await t.query(api.posts.getShareMetadata, { postId })).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

describe("posts.update", () => {
  test("only author can edit", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const postId = await textPost(ana.as, "Original");
    expect(await errorCode(ben.as.mutation(api.posts.update, { postId, text: "Hijacked" }))).toBe("FORBIDDEN");
    expect(await errorCode(ben.as.mutation(api.posts.update, { postId, visibility: "private" }))).toBe("FORBIDDEN");
    expect(await errorCode(t.mutation(api.posts.update, { postId, text: "Anon" }))).toBe("UNAUTHENTICATED");
    expect((await ben.as.query(api.posts.get, { postId }))?.text).toBe("Original");

    // A post the caller can't see reads as missing, so its existence doesn't leak.
    const hidden = await textPost(ana.as, "Mine alone", "private");
    expect(await errorCode(ben.as.mutation(api.posts.update, { postId: hidden, text: "x" }))).toBe("NOT_FOUND");
  });

  test("the author edits text and visibility; text edits are marked", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const postId = await textPost(ana.as, "First #old @ben");
    await ana.as.mutation(api.posts.update, { postId, visibility: "followers" });
    expect((await ana.as.query(api.posts.get, { postId }))?.editedAt).toBeNull();
    expect(await ben.as.query(api.posts.get, { postId })).toBeNull();

    await ana.as.mutation(api.posts.update, { postId, text: "Second #new", visibility: "public" });
    const view = await ben.as.query(api.posts.get, { postId });
    expect(view?.text).toBe("Second #new");
    expect(view?.editedAt).toEqual(expect.any(Number));
    expect((await t.run((ctx) => ctx.db.query("post_hashtags").collect())).map((row) => row.tag)).toEqual(["new"]);
    expect(await tag(t, "old")).toEqual({ count: 0, row: true });
    expect(await tag(t, "new")).toEqual({ count: 1, row: true });
    expect(await t.run((ctx) => ctx.db.query("mentions").collect())).toEqual([]);
  });

  test("edits follow the same text rules", async () => {
    const t = setup();
    const { as } = await signUp(t, "ana");
    const postId = await textPost(as, "Text");
    expect(await errorCode(as.mutation(api.posts.update, { postId, text: "  " }))).toBe("VALIDATION");
    expect(await errorCode(as.mutation(api.posts.update, { postId, text: "x".repeat(2001) }))).toBe("VALIDATION");
    // An image post may lose its caption.
    const image = await uploadImage(as);
    const imagePost = await as.mutation(api.posts.create, { type: "image", mediaIds: [image], text: "Caption", visibility: "public" });
    await as.mutation(api.posts.update, { postId: imagePost, text: "" });
    expect((await as.query(api.posts.get, { postId: imagePost }))?.text).toBeNull();
  });

  test("a deleted post can't be edited", async () => {
    const t = setup();
    const { as } = await signUp(t, "ana");
    const postId = await textPost(as, "Text");
    await as.mutation(api.posts.remove, { postId });
    expect(await errorCode(as.mutation(api.posts.update, { postId, text: "Back" }))).toBe("NOT_FOUND");
  });
});

describe("posts.remove", () => {
  test("the author soft-deletes; tags and mentions go with it", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const postId = await textPost(ana.as, "#bye @ben");
    expect(await errorCode(ben.as.mutation(api.posts.remove, { postId }))).toBe("FORBIDDEN");
    await ana.as.mutation(api.posts.remove, { postId });
    // Removing again is harmless.
    await ana.as.mutation(api.posts.remove, { postId });
    const row = await t.run((ctx) => ctx.db.get("posts", postId));
    expect(row?.deletedAt).toEqual(expect.any(Number));
    expect(await t.run((ctx) => ctx.db.query("post_hashtags").collect())).toEqual([]);
    expect(await t.run((ctx) => ctx.db.query("mentions").collect())).toEqual([]);
    expect(await tag(t, "bye")).toEqual({ count: 0, row: true });
    expect(await listAll(ana.as, ana.userId)).toEqual([]);
  });

  test("someone who can't see the post gets NOT_FOUND", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const postId = await textPost(ana.as, "Private", "private");
    expect(await errorCode(ben.as.mutation(api.posts.remove, { postId }))).toBe("NOT_FOUND");
  });
});

describe("posts.listByAuthor", () => {
  test("newest first, across pages, showing each viewer what they may see", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const stranger = await signUp(t, "stranger");
    const fan = await signUp(t, "fan");
    await follow(t, fan.userId, ana.userId);
    for (const [text, visibility] of [
      ["one", "public"],
      ["two", "followers"],
      ["three", "private"],
      ["four", "public"],
      ["five", "followers"],
    ] as const) {
      await textPost(ana.as, text, visibility);
    }
    const texts = async (as: TestAs | Test) => (await listAll(as, ana.userId)).map((post) => post.text);
    expect(await texts(ana.as)).toEqual(["five", "four", "three", "two", "one"]);
    expect(await texts(fan.as)).toEqual(["five", "four", "two", "one"]);
    expect(await texts(stranger.as)).toEqual(["four", "one"]);
    expect(await texts(t)).toEqual(["four", "one"]);
  });

  test("a private account's posts are for its followers; a block hides all of them", async () => {
    const t = setup();
    const ana = await signUp(t, "ana", { isPrivate: true });
    const stranger = await signUp(t, "stranger");
    const fan = await signUp(t, "fan");
    const ben = await signUp(t, "ben");
    await follow(t, fan.userId, ana.userId);
    await follow(t, ben.userId, ana.userId);
    await textPost(ana.as, "Public on a private account");
    await ana.as.mutation(api.blocks.block, { userId: ben.userId });
    expect(await listAll(stranger.as, ana.userId)).toEqual([]);
    expect(await listAll(t, ana.userId)).toEqual([]);
    expect(await listAll(ben.as, ana.userId)).toEqual([]);
    expect((await listAll(fan.as, ana.userId)).map((post) => post.text)).toEqual(["Public on a private account"]);
  });

  test("reposts are listed on the reposter's profile, each checked against its original", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const viewer = await signUp(t, "viewer");
    const kept = await textPost(ana.as, "kept");
    const narrowed = await textPost(ana.as, "narrowed");
    await textPost(ben.as, "ben's own");
    await ben.as.mutation(api.reposts.create, { postId: kept });
    await ben.as.mutation(api.reposts.create, { postId: narrowed });
    await ana.as.mutation(api.posts.update, { postId: narrowed, visibility: "followers" });
    const shown = async (as: TestAs | Test) =>
      (await listAll(as, ben.userId)).map((post) => (post.repostOf === undefined ? post.text : `↻ ${post.repostOf?.text ?? "unavailable"}`));
    expect(await shown(viewer.as)).toEqual(["↻ unavailable", "↻ kept", "ben's own"]);
    expect(await shown(t)).toEqual(["↻ unavailable", "↻ kept", "ben's own"]);
    // A block with the original's author hides only the original.
    await ana.as.mutation(api.blocks.block, { userId: viewer.userId });
    expect(await shown(viewer.as)).toEqual(["↻ unavailable", "↻ unavailable", "ben's own"]);
    // The profile count still counts Ben's own post alone.
    expect(await viewer.as.query(api.posts.count, { userId: ben.userId })).toBe(1);
  });

  test("post cards carry their image URLs", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const assetId = await uploadImage(ana.as);
    await ana.as.mutation(api.posts.create, { type: "image", mediaIds: [assetId], visibility: "public" });
    const [post] = await listAll(t, ana.userId);
    expect(post.media[0].url).toMatch(new RegExp(`/img/${assetId}\\?t=`));
  });
});

describe("posts.count", () => {
  test("each viewer counts only the posts they may see", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const stranger = await signUp(t, "stranger");
    const fan = await signUp(t, "fan");
    const ben = await signUp(t, "ben");
    await follow(t, fan.userId, ana.userId);
    await follow(t, ben.userId, ana.userId);
    const visibilities = ["public", "public", "followers", "followers", "followers", "private"] as const;
    for (const [index, visibility] of visibilities.entries()) {
      await textPost(ana.as, `Post ${index} for ${visibility}`, visibility);
    }
    const count = (as: TestAs | Test) => as.query(api.posts.count, { userId: ana.userId });
    expect(await count(ana.as)).toBe(6);
    expect(await count(fan.as)).toBe(5);
    expect(await count(stranger.as)).toBe(2);
    expect(await count(t)).toBe(2);
    // Each count matches what the same viewer's list shows (the author also sees private).
    expect(await count(fan.as)).toBe((await listAll(fan.as, ana.userId)).length);
    expect(await count(stranger.as)).toBe((await listAll(stranger.as, ana.userId)).length);
    await ana.as.mutation(api.blocks.block, { userId: ben.userId });
    expect(await count(ben.as)).toBe(0);
  });

  test("a private account shows strangers no count", async () => {
    const t = setup();
    const ana = await signUp(t, "ana", { isPrivate: true });
    const stranger = await signUp(t, "stranger");
    await textPost(ana.as, "public on a private account");
    expect(await stranger.as.query(api.posts.count, { userId: ana.userId })).toBe(0);
    expect(await t.query(api.posts.count, { userId: ana.userId })).toBe(0);
    expect(await ana.as.query(api.posts.count, { userId: ana.userId })).toBe(1);
  });

  test("a visibility edit moves the post between counts; delete takes it off once", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const fan = await signUp(t, "fan");
    await follow(t, fan.userId, ana.userId);
    const postId = await textPost(ana.as, "moving");
    const counts = async () => [
      await t.query(api.posts.count, { userId: ana.userId }),
      await fan.as.query(api.posts.count, { userId: ana.userId }),
      await ana.as.query(api.posts.count, { userId: ana.userId }),
    ];
    expect(await counts()).toEqual([1, 1, 1]);
    await ana.as.mutation(api.posts.update, { postId, visibility: "followers" });
    expect(await counts()).toEqual([0, 1, 1]);
    await ana.as.mutation(api.posts.update, { postId, visibility: "private" });
    expect(await counts()).toEqual([0, 0, 1]);
    // A text edit alone leaves the count where it is.
    await ana.as.mutation(api.posts.update, { postId, text: "edited" });
    expect(await counts()).toEqual([0, 0, 1]);
    await ana.as.mutation(api.posts.remove, { postId });
    await ana.as.mutation(api.posts.remove, { postId });
    expect(await counts()).toEqual([0, 0, 0]);
    // A failed create counts nothing.
    await errorCode(textPost(ana.as, "x".repeat(2001)));
    expect(await counts()).toEqual([0, 0, 0]);
  });
});
