// Reposts (S11): a repost is a `posts` row with `repostOfId`, no text and no media,
// public and published, fanned out like any post. One per user per post; reposting a
// repost targets its original; only public posts can be reposted. It never counts
// toward the author's post counts. Its PostView carries `repostOf`, which is null
// ("Post unavailable", never why) once the original is gone, no longer public, or
// hidden from the viewer (Review Focus 2).
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { PostView } from "../posts/types";
import { errorCode, setup, signUp, type Test, type TestAs } from "../test/helpers.testing";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("CONVEX_SITE_URL", "https://test-deployment.convex.site");
  vi.stubEnv("IMAGE_URL_SECRET", "test-image-url-secret");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** Runs every queued fan-out and cleanup job. */
async function drain(t: Test): Promise<void> {
  await t.finishAllScheduledFunctions(vi.runAllTimers, 1000);
}

function tick(): void {
  vi.setSystemTime(Date.now() + 1000);
}

async function post(as: TestAs, text = "hello", visibility: "public" | "followers" | "private" = "public"): Promise<Id<"posts">> {
  tick();
  return await as.mutation(api.posts.create, { type: "text", text, visibility });
}

async function repost(as: TestAs, postId: Id<"posts">): Promise<Id<"posts">> {
  tick();
  return await as.mutation(api.reposts.create, { postId });
}

async function repostRows(t: Test, originalId: Id<"posts">) {
  return await t.run((ctx) =>
    ctx.db
      .query("posts")
      .withIndex("by_repost_of", (q) => q.eq("repostOfId", originalId))
      .collect(),
  );
}

type Page = { page: PostView[]; isDone: boolean; continueCursor: string };

async function feed(as: TestAs): Promise<PostView[]> {
  const posts: PostView[] = [];
  let cursor: string | null = null;
  for (;;) {
    const result: Page = await as.query(api.feed.following, { paginationOpts: { numItems: 3, cursor } });
    posts.push(...result.page);
    if (result.isDone) return posts;
    cursor = result.continueCursor;
  }
}

async function profile(as: TestAs | Test, userId: Id<"users">): Promise<PostView[]> {
  const posts: PostView[] = [];
  let cursor: string | null = null;
  for (;;) {
    const result: Page = await as.query(api.posts.listByAuthor, { userId, paginationOpts: { numItems: 3, cursor } });
    posts.push(...result.page);
    if (result.isDone) return posts;
    cursor = result.continueCursor;
  }
}

describe("reposts.create", () => {
  test("a repost is a public posts row pointing at the original", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const original = await post(ana.as, "worth sharing #tag @ben");
    const repostId = await repost(ben.as, original);
    const row = await t.run((ctx) => ctx.db.get("posts", repostId));
    expect(row).toMatchObject({ authorId: ben.userId, type: "text", visibility: "public", status: "published", repostOfId: original });
    expect(row?.text).toBeUndefined();
    // Not parsed for hashtags or mentions: only the original's rows exist.
    const tags = await t.run((ctx) => ctx.db.query("post_hashtags").collect());
    expect(tags.map((tag) => tag.postId)).toEqual([original]);
    const mentions = await t.run((ctx) => ctx.db.query("mentions").collect());
    expect(mentions.map((mention) => mention.postId)).toEqual([original]);
    // Its view carries the original's.
    const view = await t.query(api.posts.get, { postId: repostId });
    expect(view?.author.username).toBe("ben");
    expect(view?.repostOf?.postId).toBe(original);
    expect(view?.repostOf?.text).toBe("worth sharing #tag @ben");
  });

  test("repost twice keeps one", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const original = await post(ana.as);
    const first = await repost(ben.as, original);
    const second = await repost(ben.as, original);
    expect(second).toBe(first);
    expect(await repostRows(t, original)).toHaveLength(1);
    expect((await t.query(api.posts.get, { postId: original }))?.counts.reposts).toBe(1);
  });

  test("repost of a repost targets the original", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cat = await signUp(t, "cat");
    const original = await post(ana.as);
    const bens = await repost(ben.as, original);
    const cats = await repost(cat.as, bens);
    const row = await t.run((ctx) => ctx.db.get("posts", cats));
    expect(row?.repostOfId).toBe(original);
    expect((await repostRows(t, original)).map((r) => r._id).sort()).toEqual([bens, cats].sort());
    // Ben reposting his own repost is reposting the original again: no-op.
    expect(await repost(ben.as, bens)).toBe(bens);
  });

  test("reposting your own public post is allowed", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const original = await post(ana.as);
    const repostId = await repost(ana.as, original);
    expect((await t.query(api.posts.get, { postId: repostId }))?.repostOf?.postId).toBe(original);
  });

  test("cannot repost followers-only post", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const fan = await signUp(t, "fan");
    const stranger = await signUp(t, "stranger");
    await fan.as.mutation(api.follows.follow, { userId: ana.userId });
    const followersOnly = await post(ana.as, "fans", "followers");
    expect(await errorCode(fan.as.mutation(api.reposts.create, { postId: followersOnly }))).toBe("FORBIDDEN");
    expect(await errorCode(ana.as.mutation(api.reposts.create, { postId: followersOnly }))).toBe("FORBIDDEN");
    // Someone who can't see it learns nothing: NOT_FOUND, like a missing post.
    expect(await errorCode(stranger.as.mutation(api.reposts.create, { postId: followersOnly }))).toBe("NOT_FOUND");
    const privatePost = await post(ana.as, "me", "private");
    expect(await errorCode(ana.as.mutation(api.reposts.create, { postId: privatePost }))).toBe("FORBIDDEN");
    // A public post on a private account isn't public either.
    const locked = await signUp(t, "locked", { isPrivate: true });
    const lockedPost = await post(locked.as, "public on a private account");
    expect(await errorCode(locked.as.mutation(api.reposts.create, { postId: lockedPost }))).toBe("FORBIDDEN");
    expect(await errorCode(t.mutation(api.reposts.create, { postId: lockedPost }))).toBe("UNAUTHENTICATED");
  });

  test("a blocked user cannot repost (NOT_FOUND)", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const original = await post(ana.as);
    await ana.as.mutation(api.blocks.block, { userId: ben.userId });
    expect(await errorCode(ben.as.mutation(api.reposts.create, { postId: original }))).toBe("NOT_FOUND");
  });
});

describe("reposts.remove", () => {
  test("undo takes the repost away, from feeds too", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const fan = await signUp(t, "fan");
    await fan.as.mutation(api.follows.follow, { userId: ben.userId });
    const original = await post(ana.as);
    const repostId = await repost(ben.as, original);
    await drain(t);
    expect((await feed(fan.as)).map((view) => view.postId)).toEqual([repostId]);
    await ben.as.mutation(api.reposts.remove, { postId: original });
    await ben.as.mutation(api.reposts.remove, { postId: original });
    await drain(t);
    expect(await repostRows(t, original)).toEqual([]);
    expect(await feed(fan.as)).toEqual([]);
    const view = await ben.as.query(api.posts.get, { postId: original });
    expect(view).toMatchObject({ viewerReposted: false, counts: { reposts: 0 } });
    // Deleting the repost row from its menu does the same as undo.
    const again = await repost(ben.as, original);
    await ben.as.mutation(api.posts.remove, { postId: again });
    expect(await repostRows(t, original)).toEqual([]);
    expect((await t.query(api.posts.get, { postId: original }))?.counts.reposts).toBe(0);
  });

  test("a repost can't be edited", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const repostId = await repost(ben.as, await post(ana.as));
    expect(await errorCode(ben.as.mutation(api.posts.update, { postId: repostId, text: "words" }))).toBe("VALIDATION");
    expect(await errorCode(ben.as.mutation(api.posts.update, { postId: repostId, visibility: "private" }))).toBe("VALIDATION");
  });
});

describe("repost view", () => {
  test("repost of deleted post renders as unavailable", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const original = await post(ana.as, "soon gone");
    const repostId = await repost(ben.as, original);
    await ana.as.mutation(api.posts.remove, { postId: original });
    const view = await t.query(api.posts.get, { postId: repostId });
    expect(view).not.toBeNull();
    expect(view?.repostOf).toBeNull();
    // On the reposter's profile, too: the card stays, the original doesn't.
    const [shown] = await profile(t, ben.userId);
    expect(shown.postId).toBe(repostId);
    expect(shown.repostOf).toBeNull();
    // And a moderator-removed original reads the same.
    const other = await post(ana.as, "removed later");
    const otherRepost = await repost(ben.as, other);
    await t.run((ctx) => ctx.db.patch("posts", other, { status: "removed" }));
    expect((await t.query(api.posts.get, { postId: otherRepost }))?.repostOf).toBeNull();
  });

  test("repost becomes unavailable when the original goes followers-only or its author blocks the viewer", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const fan = await signUp(t, "fan");
    const viewer = await signUp(t, "viewer");
    await fan.as.mutation(api.follows.follow, { userId: ana.userId });
    await viewer.as.mutation(api.follows.follow, { userId: ben.userId });
    const original = await post(ana.as, "public for now");
    const repostId = await repost(ben.as, original);
    await drain(t);
    const shown = async (as: TestAs) => (await as.query(api.posts.get, { postId: repostId }))?.repostOf?.text ?? null;
    expect(await shown(viewer.as)).toBe("public for now");

    // Ana blocks the viewer: the repost (Ben's) still shows, its original doesn't.
    await ana.as.mutation(api.blocks.block, { userId: viewer.userId });
    expect(await viewer.as.query(api.posts.get, { postId: repostId })).toMatchObject({ repostOf: null });
    const [inFeed] = await feed(viewer.as);
    expect(inFeed.postId).toBe(repostId);
    expect(inFeed.repostOf).toBeNull();
    expect((await profile(viewer.as, ben.userId))[0].repostOf).toBeNull();
    await ana.as.mutation(api.blocks.unblock, { userId: viewer.userId });
    expect(await shown(viewer.as)).toBe("public for now");

    // The original goes followers-only: unavailable to everyone through the repost, even
    // to Ana's followers (it is no longer public), while the post itself stays theirs.
    await ana.as.mutation(api.posts.update, { postId: original, visibility: "followers" });
    expect(await shown(viewer.as)).toBeNull();
    expect(await shown(fan.as)).toBeNull();
    expect(await shown(ana.as)).toBeNull();
    expect((await fan.as.query(api.posts.get, { postId: original }))?.text).toBe("public for now");
    // A block in the other direction (the viewer blocks Ana) hides it as well.
    await ana.as.mutation(api.posts.update, { postId: original, visibility: "public" });
    await viewer.as.mutation(api.blocks.block, { userId: ana.userId });
    expect(await shown(viewer.as)).toBeNull();
  });

  test("a reposter hidden from you hides the repost itself", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const viewer = await signUp(t, "viewer");
    const repostId = await repost(ben.as, await post(ana.as));
    await ben.as.mutation(api.blocks.block, { userId: viewer.userId });
    expect(await viewer.as.query(api.posts.get, { postId: repostId })).toBeNull();
    expect(await profile(viewer.as, ben.userId)).toEqual([]);
  });

  test("viewerReposted marks the original for the undo state", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const original = await post(ana.as);
    expect((await ben.as.query(api.posts.get, { postId: original }))?.viewerReposted).toBe(false);
    const repostId = await repost(ben.as, original);
    expect((await ben.as.query(api.posts.get, { postId: original }))?.viewerReposted).toBe(true);
    expect((await ana.as.query(api.posts.get, { postId: original }))?.viewerReposted).toBe(false);
    // Through the repost card too.
    expect((await ben.as.query(api.posts.get, { postId: repostId }))?.repostOf?.viewerReposted).toBe(true);
    expect((await t.query(api.posts.get, { postId: original }))?.viewerReposted).toBe(false);
  });
});

describe("reposts in feeds and counts", () => {
  test("repost reaches the reposter's followers' feeds", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const fan = await signUp(t, "fan");
    const stranger = await signUp(t, "stranger");
    await fan.as.mutation(api.follows.follow, { userId: ben.userId });
    const original = await post(ana.as, "from ana");
    await drain(t);
    expect(await feed(fan.as)).toEqual([]);
    const repostId = await repost(ben.as, original);
    await drain(t);
    const [item] = await feed(fan.as);
    expect(item).toMatchObject({ postId: repostId, author: { username: "ben" }, repostOf: { postId: original, text: "from ana" } });
    // Ben's own feed has it too; a stranger's doesn't.
    expect((await feed(ben.as)).map((view) => view.postId)).toEqual([repostId]);
    expect(await feed(stranger.as)).toEqual([]);
    // A follow that starts later backfills reposts like posts.
    await stranger.as.mutation(api.follows.follow, { userId: ben.userId });
    await drain(t);
    expect((await feed(stranger.as)).map((view) => view.postId)).toEqual([repostId]);
  });

  test("a repost of a muted author's post stays out of the muter's feed", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const fan = await signUp(t, "fan");
    await fan.as.mutation(api.follows.follow, { userId: ben.userId });
    await repost(ben.as, await post(ana.as));
    await drain(t);
    expect(await feed(fan.as)).toHaveLength(1);
    await fan.as.mutation(api.mutes.mute, { userId: ana.userId });
    expect(await feed(fan.as)).toEqual([]);
  });

  test("reposts don't change post counts", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    await post(ben.as, "ben's own");
    const original = await post(ana.as);
    const count = () => t.query(api.posts.count, { userId: ben.userId });
    expect(await count()).toBe(1);
    await repost(ben.as, original);
    expect(await count()).toBe(1);
    expect(await ben.as.query(api.posts.count, { userId: ben.userId })).toBe(1);
    await ben.as.mutation(api.reposts.remove, { postId: original });
    expect(await count()).toBe(1);
    expect(await t.query(api.posts.count, { userId: ana.userId })).toBe(1);
  });

  test("comment and repost counts in PostView", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const cat = await signUp(t, "cat");
    const original = await post(ana.as);
    await repost(ben.as, original);
    const catRepost = await repost(cat.as, original);
    tick();
    const top = await ben.as.mutation(api.comments.create, { postId: original, text: "first" });
    tick();
    await cat.as.mutation(api.comments.create, { postId: original, text: "reply", parentId: top.commentId });
    const view = await t.query(api.posts.get, { postId: original });
    expect(view?.counts).toEqual({ reactions: 0, comments: 2, reposts: 2 });
    // The repost card shows the original's counts.
    expect((await t.query(api.posts.get, { postId: catRepost }))?.repostOf?.counts).toEqual({ reactions: 0, comments: 2, reposts: 2 });
    await cat.as.mutation(api.reposts.remove, { postId: catRepost });
    expect((await t.query(api.posts.get, { postId: original }))?.counts.reposts).toBe(1);
  });
});
