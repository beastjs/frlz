// Sharing an "Only you" post with chosen mutual followers: who gets in, what stays closed
// to everyone else, and every way access ends.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { errorCode, setup, signUp, type Test, type TestAs } from "../test/helpers.testing";
import { SHARE_PEOPLE_MAX } from "./shareLimits";

const SITE = "https://test-deployment.convex.site";
const paged = { paginationOpts: { cursor: null, numItems: 20 } };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-02T12:00:00Z"));
  vi.stubEnv("R2_BUCKET", "test-bucket");
  vi.stubEnv("R2_ENDPOINT", "https://test-account.r2.cloudflarestorage.com");
  vi.stubEnv("R2_ACCESS_KEY_ID", "test-access-key");
  vi.stubEnv("R2_SECRET_ACCESS_KEY", "test-secret-key");
  vi.stubEnv("CONVEX_SITE_URL", SITE);
  vi.stubEnv("IMAGE_URL_SECRET", "test-image-url-secret");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

type Person = Awaited<ReturnType<typeof signUp>>;

const settle = (t: Test) => t.finishAllScheduledFunctions(vi.runAllTimers, 1000);

async function befriend(a: Person, b: Person): Promise<void> {
  await a.as.mutation(api.follows.follow, { userId: b.userId });
  await b.as.mutation(api.follows.follow, { userId: a.userId });
}

const TEXT = "Quiet harbour #harbour";

/** Ana's "Only you" post. Ben and Ana follow each other; Fan follows Ana one way; Ana follows Idol one way. */
async function scene() {
  const t = setup();
  const [ana, ben, fan, idol, stranger] = await Promise.all(["ana", "ben", "fan", "idol", "stranger"].map((name) => signUp(t, name))) as [Person, Person, Person, Person, Person];
  await befriend(ana, ben);
  await fan.as.mutation(api.follows.follow, { userId: ana.userId });
  await ana.as.mutation(api.follows.follow, { userId: idol.userId });
  const postId = await ana.as.mutation(api.posts.create, { type: "text", text: TEXT, visibility: "private" });
  await settle(t);
  return { t, ana, ben, fan, idol, stranger, postId };
}

const sees = async (viewer: Test | TestAs, postId: Id<"posts">) => (await viewer.query(api.posts.get, { postId })) !== null;
const share = (owner: Person, postId: Id<"posts">, person: Person) => owner.as.mutation(api.postShares.share, { postId, userId: person.userId });
const unshare = (owner: Person, postId: Id<"posts">, person: Person) => owner.as.mutation(api.postShares.unshare, { postId, userId: person.userId });
const shareRows = (t: Test) => t.run((ctx) => ctx.db.query("post_shares").collect());

describe("who can open a shared post", () => {
  test("only the person it was shared with, and its author", async () => {
    const { t, ana, ben, fan, idol, stranger, postId } = await scene();
    expect(await sees(ben.as, postId)).toBe(false);
    await share(ana, postId, ben);
    expect(await sees(ana.as, postId)).toBe(true);
    expect(await ben.as.query(api.posts.get, { postId })).toMatchObject({ text: TEXT, visibility: "private", sharedWithViewer: true });
    for (const other of [t, fan.as, idol.as, stranger.as]) expect(await sees(other, postId)).toBe(false);
  });

  test("nothing else about the post shows up anywhere, for them or anyone else", async () => {
    const { t, ana, ben, fan, stranger, postId } = await scene();
    await share(ana, postId, ben);
    await t.mutation(internal.discovery.scores.refreshPosts, {});
    await settle(t);
    for (const viewer of [t, ben.as, fan.as, stranger.as]) {
      expect((await viewer.query(api.posts.listByAuthor, { userId: ana.userId, ...paged })).page).toEqual([]);
      expect(await viewer.query(api.posts.count, { userId: ana.userId })).toBe(0);
      expect((await viewer.query(api.hashtags.posts, { tag: "harbour", ...paged })).page).toEqual([]);
      expect(await viewer.query(api.search.posts, { q: "harbour" })).toEqual([]);
      expect((await viewer.query(api.feed.discover, paged)).page).toEqual([]);
      expect(await viewer.query(api.posts.getShareMetadata, { postId })).toBeNull();
    }
    for (const viewer of [ben.as, fan.as, stranger.as]) expect((await viewer.query(api.feed.following, paged)).page).toEqual([]);
    expect(await t.query(internal.posts.share.card, { postId })).toBeNull();
  });

  test("everyone else gets nothing and NOT_FOUND from what hangs off the post", async () => {
    const { t, ana, ben, fan, postId } = await scene();
    await share(ana, postId, ben);
    await ben.as.mutation(api.comments.create, { postId, text: "Lovely light." });
    expect((await t.query(api.comments.list, { postId, sort: "new", ...paged })).page).toEqual([]);
    expect(await fan.as.query(api.reactions.summary, { postId })).toBeNull();
    for (const attempt of [
      () => fan.as.mutation(api.comments.create, { postId, text: "Let me in" }),
      () => fan.as.mutation(api.reactions.set, { postId, type: "like" }),
      () => fan.as.mutation(api.bookmarks.add, { postId }),
      () => fan.as.mutation(api.reposts.create, { postId }),
      () => fan.as.mutation(api.postShares.share, { postId, userId: ben.userId }),
      () => fan.as.mutation(api.postShares.unshare, { postId, userId: ben.userId }),
    ]) expect(await errorCode(attempt())).toBe("NOT_FOUND");
    expect(await fan.as.query(api.postShares.list, { postId })).toBeNull();
    expect(await fan.as.query(api.postShares.people, { postId, q: "" })).toBeNull();
  });

  test("a post that was public closes to old readers but opens to the person it's shared with", async () => {
    const { t, ana, ben, fan } = await scene();
    const postId = await ana.as.mutation(api.posts.create, { type: "text", text: "Was public", visibility: "public" });
    const repostId = await fan.as.mutation(api.reposts.create, { postId });
    await fan.as.mutation(api.bookmarks.add, { postId });
    await ana.as.mutation(api.posts.update, { postId, visibility: "private" });
    await share(ana, postId, ben);
    await settle(t);
    expect(await sees(ben.as, postId)).toBe(true);
    expect(await sees(fan.as, postId)).toBe(false);
    expect((await fan.as.query(api.bookmarks.list, paged)).page).toEqual([]);
    for (const viewer of [fan.as, ben.as]) expect(await viewer.query(api.posts.get, { postId: repostId })).toMatchObject({ repostOf: null });
  });
});

describe("what the person can do", () => {
  test("comment, react, bookmark and report, but not repost, edit or share on", async () => {
    const { t, ana, ben, fan, postId } = await scene();
    await share(ana, postId, ben);
    await ben.as.mutation(api.comments.create, { postId, text: "Lovely light." });
    await ben.as.mutation(api.reactions.set, { postId, type: "love" });
    await ben.as.mutation(api.bookmarks.add, { postId });
    expect((await ben.as.query(api.bookmarks.list, paged)).page).toMatchObject([{ postId, counts: { comments: 1, reactions: 1 } }]);
    await ben.as.mutation(api.reports.create, { targetType: "post", targetId: postId, reason: "spam" });
    expect(await errorCode(ben.as.mutation(api.reposts.create, { postId }))).toBe("FORBIDDEN");
    expect(await errorCode(ben.as.mutation(api.posts.update, { postId, text: "Mine now" }))).toBe("FORBIDDEN");
    expect(await errorCode(ben.as.mutation(api.postShares.share, { postId, userId: fan.userId }))).toBe("FORBIDDEN");
    // Nor learn who else has it.
    expect(await ben.as.query(api.postShares.list, { postId })).toBeNull();
    expect(await ben.as.query(api.posts.get, { postId })).not.toHaveProperty("sharedWithCount");
    await settle(t);
  });

  test("play the video, until access ends", async () => {
    const { t, ana, ben, fan } = await scene();
    const postId = await t.run(async (ctx) => {
      const assetId = await ctx.db.insert("media_assets", {
        ownerId: ana.userId, kind: "video", status: "ready", muxPlaybackId: "signed-playback", durationSeconds: 60,
        contentType: "video/mp4", size: 10, createdAt: 1,
      });
      const id = await ctx.db.insert("posts", { authorId: ana.userId, type: "video", visibility: "private", status: "published", createdAt: 1 });
      await ctx.db.insert("post_media", { postId: id, assetId, order: 0 });
      return id;
    });
    const target = (viewer: Test | TestAs) => viewer.query(internal.posts.video.videoPlaybackTarget, { postId });
    await share(ana, postId, ben);
    expect(await target(ben.as)).toMatchObject({ playbackId: "signed-playback" });
    for (const other of [t, fan.as]) expect(await errorCode(target(other))).toBe("NOT_FOUND");
    await unshare(ana, postId, ben);
    expect(await errorCode(target(ben.as))).toBe("NOT_FOUND");
  });
});

describe("images", () => {
  const open = (t: Test, url: string) => t.fetch(url.slice(SITE.length), { redirect: "manual" });

  async function photoPost(owner: Person, visibility: "public" | "private") {
    const { assetId } = await owner.as.mutation(api.media.createImageUploadUrl, { contentType: "image/jpeg", size: 1000 });
    await owner.as.mutation(api.media.confirmImageUpload, { assetId });
    return { assetId, postId: await owner.as.mutation(api.posts.create, { type: "image", mediaIds: [assetId], visibility }) };
  }
  const imageOf = async (viewer: TestAs, postId: Id<"posts">) => (await viewer.query(api.posts.get, { postId }))!.media[0]!.url!;

  test("open for the author and the person, and close when access ends", async () => {
    const { t, ana, ben, fan } = await scene();
    const { postId } = await photoPost(ana, "private");
    await share(ana, postId, ben);
    const [anas, bens] = [await imageOf(ana.as, postId), await imageOf(ben.as, postId)];
    for (const url of [anas, bens]) {
      const response = await open(t, url);
      expect(response.status).toBe(302);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
    }
    // Ben's address can't be made into Ana's, or anyone else's.
    for (const userId of [ana.userId, fan.userId]) {
      expect((await open(t, bens.replace(ben.userId, userId))).status).toBe(404);
    }
    await unshare(ana, postId, ben);
    expect((await open(t, bens)).status).toBe(404);
    expect((await open(t, anas)).status).toBe(302);
  });

  test("an address from when the post was public stops working once it is Only you", async () => {
    const { t, ana, fan } = await scene();
    const { postId, assetId } = await photoPost(ana, "public");
    const old = await imageOf(fan.as, postId);
    expect((await open(t, old)).status).toBe(302);
    await ana.as.mutation(api.posts.update, { postId, visibility: "private" });
    expect((await open(t, old)).status).toBe(404);
    expect((await open(t, `${SITE}/img/${assetId}`)).status).toBe(404);
    expect((await open(t, `${SITE}/img/${assetId}?share=1`)).status).toBe(404);
    expect((await open(t, await imageOf(ana.as, postId))).status).toBe(302);
  });

  test("a moderator reviewing a report still sees them", async () => {
    const { t, ana, ben } = await scene();
    const moderator = await signUp(t, "mod_reviewer", { role: "moderator" });
    const { postId } = await photoPost(ana, "private");
    await share(ana, postId, ben);
    await ben.as.mutation(api.reports.create, { targetType: "post", targetId: postId, reason: "spam" });
    const { page } = await moderator.as.query(api.admin.listReports, { status: "open", ...paged });
    const url = page[0]!.preview!.images[0]!;
    expect((await open(t, url)).status).toBe(302);
  });
});

describe("how access ends", () => {
  test.each([
    ["the author unfollows", (ana: Person, ben: Person) => ana.as.mutation(api.follows.unfollow, { userId: ben.userId })],
    ["the person unfollows", (ana: Person, ben: Person) => ben.as.mutation(api.follows.unfollow, { userId: ana.userId })],
    ["the author blocks", (ana: Person, ben: Person) => ana.as.mutation(api.blocks.block, { userId: ben.userId })],
    ["the person blocks", (ana: Person, ben: Person) => ben.as.mutation(api.blocks.block, { userId: ana.userId })],
  ])("%s: at once, and following again doesn't bring it back", async (_name, end) => {
    const { t, ana, ben, postId } = await scene();
    await share(ana, postId, ben);
    await ben.as.mutation(api.bookmarks.add, { postId });
    await end(ana, ben);
    expect(await sees(ben.as, postId)).toBe(false);
    expect((await ben.as.query(api.bookmarks.list, paged)).page).toEqual([]);
    expect((await ben.as.query(api.notifications.list, paged)).page.filter((row) => row.type === "post_share")).toEqual([]);
    expect(await ana.as.query(api.postShares.list, { postId })).toEqual([]);
    expect(await ana.as.query(api.posts.get, { postId })).toMatchObject({ sharedWithCount: 0 });

    await ana.as.mutation(api.blocks.unblock, { userId: ben.userId });
    await ben.as.mutation(api.blocks.unblock, { userId: ana.userId });
    vi.setSystemTime(Date.now() + 1000);
    await befriend(ana, ben);
    await settle(t);
    expect(await sees(ben.as, postId)).toBe(false);
    await share(ana, postId, ben);
    expect(await sees(ben.as, postId)).toBe(true);
  });

  // Without the cleanup an unfollow does: the rule must hold on its own.
  test.each([
    ["the person's", (ana: Person, ben: Person) => [ben.userId, ana.userId] as const],
    ["the author's", (ana: Person, ben: Person) => [ana.userId, ben.userId] as const],
  ])("a row left behind never counts once %s follow ends or starts again", async (_name, pair) => {
    const { t, ana, ben, postId } = await scene();
    await t.run((ctx) => ctx.db.insert("post_shares", { postId, ownerId: ana.userId, userId: ben.userId }));
    expect(await sees(ben.as, postId)).toBe(true);
    const [followerId, followingId] = pair(ana, ben);
    await t.run(async (ctx) => {
      const follow = await ctx.db.query("follows").withIndex("by_pair", (q) => q.eq("followerId", followerId).eq("followingId", followingId)).unique();
      await ctx.db.delete("follows", follow!._id);
    });
    expect(await sees(ben.as, postId)).toBe(false);
    await t.run((ctx) => ctx.db.insert("follows", { followerId, followingId, createdAt: Date.now() }));
    expect(await sees(ben.as, postId)).toBe(false);
    // Sharing again replaces the old row.
    await share(ana, postId, ben);
    expect(await sees(ben.as, postId)).toBe(true);
    expect(await shareRows(t)).toHaveLength(1);
  });

  test("the author removes them", async () => {
    const { ana, ben, postId } = await scene();
    await share(ana, postId, ben);
    await unshare(ana, postId, ben);
    expect(await sees(ben.as, postId)).toBe(false);
    expect((await ben.as.query(api.notifications.list, paged)).page.filter((row) => row.type === "post_share")).toEqual([]);
    expect(await errorCode(ben.as.mutation(api.comments.create, { postId, text: "Still here?" }))).toBe("NOT_FOUND");
    // Again changes nothing.
    expect(await unshare(ana, postId, ben)).toBeNull();
  });

  test("a wider audience clears the list, so going back to Only you starts empty", async () => {
    const { t, ana, ben, postId } = await scene();
    await share(ana, postId, ben);
    await ana.as.mutation(api.posts.update, { postId, visibility: "followers" });
    expect(await sees(ben.as, postId)).toBe(true);
    expect(await shareRows(t)).toEqual([]);
    await ana.as.mutation(api.posts.update, { postId, visibility: "private" });
    expect(await sees(ben.as, postId)).toBe(false);
  });

  test("editing the text keeps it", async () => {
    const { ana, ben, postId } = await scene();
    await share(ana, postId, ben);
    await ana.as.mutation(api.posts.update, { postId, text: "Quieter harbour" });
    expect(await ben.as.query(api.posts.get, { postId })).toMatchObject({ text: "Quieter harbour" });
  });

  test("deleting the post ends it", async () => {
    const { t, ana, ben, postId } = await scene();
    await share(ana, postId, ben);
    await ana.as.mutation(api.posts.remove, { postId });
    expect(await sees(ben.as, postId)).toBe(false);
    expect(await shareRows(t)).toEqual([]);
  });
});

describe("sharing", () => {
  test("needs both to follow each other, and never says who blocked whom", async () => {
    const { t, ana, ben, fan, idol, stranger, postId } = await scene();
    await ben.as.mutation(api.blocks.block, { userId: ana.userId });
    const messages = new Set<string>();
    for (const person of [fan, idol, stranger, ben]) {
      const error = await share(ana, postId, person).catch((err: { data: { code: string; message: string } }) => err.data);
      expect(error).toMatchObject({ code: "FORBIDDEN" });
      messages.add((error as { message: string }).message);
    }
    expect([...messages]).toEqual(["You can share with people you follow who follow you back."]);
    expect(await shareRows(t)).toEqual([]);
  });

  test("twice is once", async () => {
    const { t, ana, ben, postId } = await scene();
    await share(ana, postId, ben);
    await share(ana, postId, ben);
    expect(await shareRows(t)).toHaveLength(1);
    expect(await ana.as.query(api.posts.get, { postId })).toMatchObject({ sharedWithCount: 1 });
  });

  test("only an Only you post of yours that is published, and not a broadcast's", async () => {
    const { t, ana, ben } = await scene();
    const make = (fields: { visibility: "public" | "followers" | "private"; status?: "processing"; type?: "live_announcement" }) =>
      t.run((ctx) => ctx.db.insert("posts", { authorId: ana.userId, type: "text", text: "x", status: "published", createdAt: 1, ...fields }));
    for (const fields of [
      { visibility: "public" }, { visibility: "followers" },
      { visibility: "private", status: "processing" }, { visibility: "private", type: "live_announcement" },
    ] as const) {
      const postId = await make(fields);
      expect(await errorCode(share(ana, postId, ben)), JSON.stringify(fields)).toBe("VALIDATION");
    }
    const postId = await make({ visibility: "private" });
    expect(await errorCode(share(ana, postId, ana))).toBe("VALIDATION");
    expect(await errorCode(t.mutation(api.postShares.share, { postId, userId: ben.userId }))).toBe("UNAUTHENTICATED");
  });

  test(`reaches ${SHARE_PEOPLE_MAX} people at most`, async () => {
    const { t, ana, ben, postId } = await scene();
    const friends = await t.run(async (ctx) => {
      const ids: Id<"users">[] = [];
      const template = (await ctx.db.get("users", ben.userId))!;
      const { _id, _creationTime, ...fields } = template;
      for (let i = 0; i < SHARE_PEOPLE_MAX; i += 1) ids.push(await ctx.db.insert("users", { ...fields, tokenIdentifier: `firebase|friend-${i}` }));
      for (const id of ids) await ctx.db.insert("post_shares", { postId, ownerId: ana.userId, userId: id });
      return ids;
    });
    expect(friends).toHaveLength(SHARE_PEOPLE_MAX);
    expect(await errorCode(share(ana, postId, ben))).toBe("VALIDATION");
  });

  test("tells them once, unless they muted the author or turned it off", async () => {
    const { t, ana, ben, postId } = await scene();
    const told = async (person: Person) => (await person.as.query(api.notifications.list, paged)).page.filter((row) => row.type === "post_share");
    await share(ana, postId, ben);
    expect(await told(ben)).toMatchObject([{ postId, actor: { username: "ana" } }]);
    await unshare(ana, postId, ben);
    await share(ana, postId, ben);
    expect(await told(ben)).toHaveLength(1);

    const [cyd, dee] = [await signUp(t, "cyd"), await signUp(t, "dee")];
    for (const person of [cyd, dee]) await befriend(ana, person);
    await cyd.as.mutation(api.mutes.mute, { userId: ana.userId });
    await dee.as.mutation(api.notifications.updatePreferences, { type: "post_share", inApp: false });
    for (const person of [cyd, dee]) {
      await share(ana, postId, person);
      expect(await told(person)).toEqual([]);
      expect(await sees(person.as, postId)).toBe(true);
    }
  });
});

describe("the dialog's lists", () => {
  const names = (people: { username: string }[] | null) => people?.map((person) => person.username).sort();

  test("people are your mutual follows without access; the list is those with it", async () => {
    const { t, ana, ben, postId } = await scene();
    const cyd = await signUp(t, "cyd");
    await befriend(ana, cyd);
    const people = (q = "") => ana.as.query(api.postShares.people, { postId, q });
    const list = () => ana.as.query(api.postShares.list, { postId });
    expect(names(await people())).toEqual(["ben", "cyd"]);
    expect(await list()).toEqual([]);
    await share(ana, postId, ben);
    expect(names(await people())).toEqual(["cyd"]);
    expect(names(await list())).toEqual(["ben"]);
    expect(names(await people("cy"))).toEqual(["cyd"]);
    // Found by search only when mutual and without access.
    for (const q of ["ben", "fan", "idol", "stranger"]) expect(await people(q)).toEqual([]);
  });

  test("a suspended account isn't offered", async () => {
    const { t, ana, ben, postId } = await scene();
    await t.run((ctx) => ctx.db.patch("users", ben.userId, { status: "suspended" }));
    expect(await ana.as.query(api.postShares.people, { postId, q: "" })).toEqual([]);
    expect(await errorCode(share(ana, postId, ben))).toBe("FORBIDDEN");
  });
});

test("deleting an account removes the shares it made and was given", async () => {
  const { t, ana, ben, postId } = await scene();
  const bens = await ben.as.mutation(api.posts.create, { type: "text", text: "For Ana only", visibility: "private" });
  await share(ana, postId, ben);
  await share(ben, bens, ana);
  const { deletionServices } = await import("../users/deletionProvider");
  vi.spyOn(deletionServices, "firebase").mockResolvedValue(undefined);
  await ben.as.mutation(api.users.requestDeletion, { username: "ben" });
  expect(await sees(ana.as, bens)).toBe(false);
  await settle(t);
  expect(await shareRows(t)).toEqual([]);
});

describe("media shared with you (the Media tab)", () => {
  async function photo(owner: Person, visibility: "public" | "private" = "private", photos = 1) {
    const mediaIds: Id<"media_assets">[] = [];
    for (let i = 0; i < photos; i++) {
      const { assetId } = await owner.as.mutation(api.media.createImageUploadUrl, { contentType: "image/jpeg", size: 1000 });
      await owner.as.mutation(api.media.confirmImageUpload, { assetId });
      mediaIds.push(assetId);
    }
    return await owner.as.mutation(api.posts.create, { type: photos === 1 ? "image" : "carousel", mediaIds, visibility });
  }
  const shared = async (viewer: Test | TestAs) => (await viewer.query(api.postShares.listMedia, paged)).page;
  const sharedIds = async (viewer: Test | TestAs) => (await shared(viewer)).map((tile) => tile.postId);

  test("only the person it was shared with gets it, last shared first, with who shared it", async () => {
    const { t, ana, ben, fan, stranger, postId: words } = await scene();
    const [older, newer] = [await photo(ana), await photo(ana, "private", 3)];
    await photo(ana); // never shared
    await share(ana, words, ben); // text: not media
    await share(ana, newer, ben);
    vi.advanceTimersByTime(1000);
    await share(ana, older, ben);
    expect(await shared(ben.as)).toMatchObject([
      { postId: older, type: "image", mediaCount: 1, sharedBy: "ana" },
      { postId: newer, type: "carousel", mediaCount: 3, sharedBy: "ana" },
    ]);
    expect((await shared(ben.as))[0]!.imageUrl).toContain("/img/");
    for (const viewer of [t, ana.as, fan.as, stranger.as]) expect(await shared(viewer)).toEqual([]);
    // Nobody finds it on either profile, Ben included.
    for (const viewer of [t, ben.as, fan.as]) {
      for (const { userId } of [ana, ben]) {
        expect((await viewer.query(api.posts.listMediaByAuthor, { userId, ...paged })).page).toEqual([]);
      }
    }
  });

  test("it leaves as soon as access ends, however it ends", async () => {
    for (const end of [
      (ana: Person, ben: Person, postId: Id<"posts">) => unshare(ana, postId, ben),
      (ana: Person, ben: Person) => ben.as.mutation(api.follows.unfollow, { userId: ana.userId }),
      (ana: Person, ben: Person) => ana.as.mutation(api.blocks.block, { userId: ben.userId }),
      (ana: Person, _ben: Person, postId: Id<"posts">) => ana.as.mutation(api.posts.remove, { postId }),
      (ana: Person, _ben: Person, postId: Id<"posts">) => ana.as.mutation(api.posts.update, { postId, visibility: "public" }),
    ]) {
      const { ana, ben } = await scene();
      const postId = await photo(ana);
      await share(ana, postId, ben);
      expect(await sharedIds(ben.as)).toEqual([postId]);
      await end(ana, ben, postId);
      expect(await sharedIds(ben.as)).toEqual([]);
    }
  });

  test("someone you muted can't put media in your tab", async () => {
    const { ana, ben } = await scene();
    const postId = await photo(ana);
    await share(ana, postId, ben);
    await ben.as.mutation(api.mutes.mute, { userId: ana.userId });
    expect(await sharedIds(ben.as)).toEqual([]);
    expect(await sees(ben.as, postId)).toBe(true);
  });
});
