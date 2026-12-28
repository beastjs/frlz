import type { FunctionReturnType } from "convex/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { HOUR_MS } from "../discovery/score";
import type { PostVisibility } from "../lib/validators";
import { publishVideoPost } from "../posts/video";
import { setup, signUp, type Test, type TestAs } from "../test/helpers.testing";
import { deletionServices } from "../users/deletionProvider";
import { scoreReel } from "./list";

const T0 = Date.parse("2026-12-28T12:00:00.000Z");
const PLAYBACK_ID = "pb-reel-signed";
const page = { paginationOpts: { numItems: 20, cursor: null } };

type Author = Awaited<ReturnType<typeof signUp>>;
type Reader = Pick<TestAs, "query">;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function drain(t: Test): Promise<void> {
  await t.finishAllScheduledFunctions(vi.runAllTimers, 1000);
}

/** An uploaded video, as Mux leaves it: `ready` with its length and shape, or still `pending`. */
async function videoAsset(
  t: Test,
  author: Author,
  { seconds = 30, ratio = 9 / 16, ready = true }: { seconds?: number; ratio?: number; ready?: boolean } = {},
): Promise<Id<"media_assets">> {
  return await t.run((ctx) => ctx.db.insert("media_assets", {
    ownerId: author.userId, kind: "video", contentType: "video/mp4", size: 100, createdAt: Date.now(), muxUploadId: "reel-upload",
    ...(ready
      ? { status: "ready" as const, muxPlaybackId: PLAYBACK_ID, durationSeconds: seconds, aspectRatio: ratio }
      : { status: "pending" as const }),
  }));
}

async function postReel(
  t: Test,
  author: Author,
  { visibility = "public", ...video }: { seconds?: number; ratio?: number; visibility?: PostVisibility } = {},
): Promise<Id<"posts">> {
  const assetId = await videoAsset(t, author, video);
  const postId = await author.as.mutation(api.posts.create, { type: "video", mediaIds: [assetId], visibility });
  await drain(t);
  return postId;
}

/** The feed's post IDs, in order, as `as` sees it. */
async function ids(as: Reader): Promise<Id<"posts">[]> {
  return (await as.query(api.reels.feed, page)).page.map((post) => post.postId);
}

async function reelRows(t: Test) {
  return await t.run((ctx) => ctx.db.query("reels").collect());
}

/** The five-minute job, run at `at`, with everything it schedules. */
async function refreshAt(t: Test, at: number): Promise<void> {
  vi.setSystemTime(at);
  await t.mutation(internal.discovery.scores.refreshPosts, {});
  await drain(t);
}

test("a qualifying video is in, newest first", async () => {
  const t = setup();
  const author = await signUp(t, "author");
  const first = await postReel(t, author);
  vi.setSystemTime(Date.now() + 1000);
  const second = await postReel(t, author, { seconds: 90, ratio: 1 });
  expect(await ids(t)).toEqual([second, first]);
});

test("landscape, long, image and text posts are out", async () => {
  const t = setup();
  const author = await signUp(t, "author");
  await postReel(t, author, { ratio: 16 / 9 });
  await postReel(t, author, { seconds: 91 });
  const imageId = await t.run((ctx) => ctx.db.insert("media_assets", {
    ownerId: author.userId, kind: "image", status: "ready", r2Key: "images/one.jpg", contentType: "image/jpeg", size: 100, createdAt: Date.now(),
  }));
  await author.as.mutation(api.posts.create, { type: "image", mediaIds: [imageId], visibility: "public" });
  await author.as.mutation(api.posts.create, { type: "text", text: "Only words", visibility: "public" });
  await drain(t);
  expect(await ids(t)).toEqual([]);
  expect(await reelRows(t)).toEqual([]);
});

test("a repost of a reel doesn't list it twice", async () => {
  const t = setup();
  const author = await signUp(t, "author");
  const fan = await signUp(t, "fan");
  const post = await postReel(t, author);
  await fan.as.mutation(api.reposts.create, { postId: post });
  await drain(t);
  await t.mutation(internal.reels.migrations.backfillReels, { cursor: null });
  expect(await ids(t)).toEqual([post]);
});

test("a processing video joins when it is published", async () => {
  const t = setup();
  const author = await signUp(t, "author");
  const assetId = await videoAsset(t, author, { ready: false });
  const post = await author.as.mutation(api.posts.create, { type: "video", mediaIds: [assetId], visibility: "public" });
  await drain(t);
  expect(await ids(author.as)).toEqual([]);
  await t.run(async (ctx) => {
    await ctx.db.patch("media_assets", assetId, { status: "ready", muxPlaybackId: PLAYBACK_ID, durationSeconds: 30, aspectRatio: 9 / 16 });
    await publishVideoPost(ctx, assetId);
  });
  await drain(t);
  expect(await ids(t)).toEqual([post]);
});

test("audience changes move it out and back", async () => {
  const t = setup();
  const author = await signUp(t, "author");
  const post = await postReel(t, author);
  for (const visibility of ["followers", "private"] as const) {
    await author.as.mutation(api.posts.update, { postId: post, visibility });
    expect(await ids(author.as)).toEqual([]);
    expect(await reelRows(t)).toEqual([]);
  }
  await author.as.mutation(api.posts.update, { postId: post, visibility: "public" });
  await drain(t);
  expect(await ids(t)).toEqual([post]);
});

test("deleting or moderator removal takes it out", async () => {
  const t = setup();
  const author = await signUp(t, "author");
  const moderator = await signUp(t, "moderator", { role: "moderator" });
  const deleted = await postReel(t, author);
  const removed = await postReel(t, author);
  await author.as.mutation(api.posts.remove, { postId: deleted });
  expect(await ids(t)).toEqual([removed]);
  const { reportId } = await moderator.as.mutation(api.reports.create, { targetType: "post", targetId: removed, reason: "spam" });
  await moderator.as.mutation(api.admin.resolveReport, { reportId, action: "remove" });
  await drain(t);
  expect(await ids(t)).toEqual([]);
  expect(await reelRows(t)).toEqual([]);
});

test("private, suspended, blocked (either way) and muted authors are hidden", async () => {
  const t = setup();
  const viewer = await signUp(t, "viewer");
  const author = await signUp(t, "author");
  const post = await postReel(t, author);
  expect(await ids(viewer.as)).toEqual([post]);

  await viewer.as.mutation(api.mutes.mute, { userId: author.userId });
  expect(await ids(viewer.as)).toEqual([]);
  await viewer.as.mutation(api.mutes.unmute, { userId: author.userId });

  await viewer.as.mutation(api.blocks.block, { userId: author.userId });
  expect(await ids(viewer.as)).toEqual([]);
  await viewer.as.mutation(api.blocks.unblock, { userId: author.userId });

  await author.as.mutation(api.blocks.block, { userId: viewer.userId });
  expect(await ids(viewer.as)).toEqual([]);
  await author.as.mutation(api.blocks.unblock, { userId: viewer.userId });
  expect(await ids(viewer.as)).toEqual([post]);

  await author.as.mutation(api.settings.update, { isPrivate: true });
  expect(await ids(viewer.as)).toEqual([]);
  expect(await ids(author.as)).toEqual([]);
  await author.as.mutation(api.settings.update, { isPrivate: false });
  expect(await ids(viewer.as)).toEqual([post]);

  await t.run((ctx) => ctx.db.patch("users", author.userId, { status: "suspended" }));
  expect(await ids(viewer.as)).toEqual([]);
});

test("get follows the same rules", async () => {
  const t = setup();
  const author = await signUp(t, "author");
  const follower = await signUp(t, "follower");
  await follower.as.mutation(api.follows.follow, { userId: author.userId });
  const post = await postReel(t, author);
  const landscape = await postReel(t, author, { ratio: 16 / 9 });
  expect(await t.query(api.reels.get, { postId: post })).toMatchObject({ postId: post, author: { username: "author" } });
  expect(await t.query(api.reels.get, { postId: landscape })).toBeNull();
  await follower.as.mutation(api.mutes.mute, { userId: author.userId });
  expect(await follower.as.query(api.reels.get, { postId: post })).toBeNull();
  await follower.as.mutation(api.mutes.unmute, { userId: author.userId });
  await author.as.mutation(api.posts.update, { postId: post, visibility: "followers" });
  expect(await t.query(api.reels.get, { postId: post })).toBeNull();
  expect(await follower.as.query(api.reels.get, { postId: post })).toBeNull();
});

test("a row left behind never shows a post its audience rules out", async () => {
  const t = setup();
  const author = await signUp(t, "author");
  const post = await postReel(t, author);
  await t.run((ctx) => ctx.db.patch("posts", post, { visibility: "followers" }));
  expect(await reelRows(t)).toHaveLength(1);
  expect(await ids(author.as)).toEqual([]);
  expect(await author.as.query(api.reels.get, { postId: post })).toBeNull();
});

test("backfill fills missing rows and is safe to repeat", async () => {
  const t = setup();
  const author = await signUp(t, "author");
  const first = await postReel(t, author);
  vi.setSystemTime(Date.now() + 1000);
  const second = await postReel(t, author);
  await postReel(t, author, { ratio: 16 / 9 });
  await postReel(t, author, { visibility: "followers" });
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query("reels").collect()) await ctx.db.delete("reels", row._id);
  });
  expect(await ids(t)).toEqual([]);
  for (let run = 0; run < 2; run += 1) {
    await t.mutation(internal.reels.migrations.backfillReels, { cursor: null });
    await drain(t);
    expect((await reelRows(t)).map((row) => row.postId).sort()).toEqual([first, second].sort());
  }
  expect(await ids(t)).toEqual([second, first]);
});

test("the backfill carries on past its first batch", async () => {
  const t = setup();
  const author = await signUp(t, "author");
  const post = await postReel(t, author);
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query("reels").collect()) await ctx.db.delete("reels", row._id);
    // Older posts, so the fill reaches the reel only in its second batch.
    for (let i = 1; i <= 100; i += 1) {
      await ctx.db.insert("posts", {
        authorId: author.userId, type: "text", text: `Note ${i}`, visibility: "public", status: "published", createdAt: T0 - i,
      });
    }
  });
  await t.mutation(internal.reels.migrations.backfillReels, { cursor: null });
  await drain(t);
  expect(await ids(t)).toEqual([post]);
});

test("purging an account leaves no reels rows", async () => {
  const t = setup();
  const author = await signUp(t, "author");
  await postReel(t, author);
  expect(await reelRows(t)).toHaveLength(1);
  vi.spyOn(deletionServices, "video").mockResolvedValue(undefined);
  vi.spyOn(deletionServices, "firebase").mockResolvedValue(undefined);
  await author.as.mutation(api.users.requestDeletion, { username: "author" });
  await drain(t);
  expect(await t.run((ctx) => ctx.db.query("posts").collect())).toEqual([]);
  expect(await reelRows(t)).toEqual([]);
});

test("no playback ID in the answer", async () => {
  const t = setup();
  const author = await signUp(t, "author");
  const postId = await postReel(t, author);
  const feed = await author.as.query(api.reels.feed, page);
  const reel = await author.as.query(api.reels.get, { postId });
  expect(feed.page).toHaveLength(1);
  expect(reel).not.toBeNull();
  expect(JSON.stringify(feed)).not.toContain(PLAYBACK_ID);
  expect(JSON.stringify(reel)).not.toContain(PLAYBACK_ID);
});

test("a liked recent reel comes before a newer one with none", async () => {
  vi.setSystemTime(T0 - 24 * HOUR_MS);
  const t = setup();
  const author = await signUp(t, "author");
  const fan = await signUp(t, "fan");
  const liked = await postReel(t, author);
  const landscape = await postReel(t, author, { ratio: 16 / 9 });
  vi.setSystemTime(T0 - 23 * HOUR_MS);
  const newer = await postReel(t, author);
  for (const postId of [liked, landscape]) await fan.as.mutation(api.reactions.set, { postId, type: "like" });
  expect(await ids(t)).toEqual([newer, liked]);
  await refreshAt(t, T0);
  expect(await ids(t)).toEqual([liked, newer]);
  const score = await t.run((ctx) => ctx.db.query("post_scores").withIndex("by_post", (q) => q.eq("postId", liked)).unique());
  expect(score).not.toBeNull();
  expect((await reelRows(t)).find((row) => row.postId === liked)?.rank).toBe(score?.baseScore);
  // Syncing a reel that is already listed keeps its place.
  await t.mutation(internal.reels.migrations.backfillReels, { cursor: null });
  await drain(t);
  expect(await ids(t)).toEqual([liked, newer]);
});

test("every recent reel comes before older ones, which run newest first", async () => {
  vi.setSystemTime(T0 - 100 * HOUR_MS);
  const t = setup();
  const author = await signUp(t, "author");
  const oldest = await postReel(t, author);
  vi.setSystemTime(T0 - 80 * HOUR_MS);
  const older = await postReel(t, author);
  vi.setSystemTime(T0 - HOUR_MS);
  const recent = await postReel(t, author);
  // However popular it was, a reel past the window goes by date.
  await t.run((ctx) => scoreReel(ctx, oldest, 1));
  expect((await ids(t))[0]).toBe(oldest);
  await refreshAt(t, T0);
  expect(await ids(t)).toEqual([recent, older, oldest]);
});

test("a reel ages out of the recent group after 72 hours", async () => {
  const t = setup();
  const author = await signUp(t, "author");
  const post = await postReel(t, author);
  const { createdAt } = (await author.as.query(api.reels.get, { postId: post }))!;
  await refreshAt(t, createdAt + 72 * HOUR_MS - 1);
  expect(await reelRows(t)).toMatchObject([{ postId: post, fresh: true }]);
  await refreshAt(t, createdAt + 72 * HOUR_MS);
  const aged = [{ postId: post, fresh: false, rank: createdAt }];
  expect(await reelRows(t)).toMatchObject(aged);
  // Leaving and coming back doesn't make it recent again.
  await author.as.mutation(api.posts.update, { postId: post, visibility: "private" });
  expect(await reelRows(t)).toEqual([]);
  await author.as.mutation(api.posts.update, { postId: post, visibility: "public" });
  expect(await reelRows(t)).toMatchObject(aged);
});

test("ageing carries on past its first batch", async () => {
  const t = setup();
  const author = await signUp(t, "author");
  const recent = await postReel(t, author);
  const old = T0 - 80 * HOUR_MS;
  await t.run(async (ctx) => {
    const postId = await ctx.db.insert("posts", {
      authorId: author.userId, type: "video", visibility: "public", status: "published", createdAt: old,
    });
    for (let i = 0; i <= 200; i += 1) await ctx.db.insert("reels", { postId, createdAt: old - i, fresh: true, rank: 0.1 });
  });
  await t.mutation(internal.reels.list.ageReels, { at: T0 });
  await drain(t);
  const rows = await reelRows(t);
  expect(rows).toHaveLength(202);
  expect(rows.filter((row) => row.fresh).map((row) => row.postId)).toEqual([recent]);
  expect(rows.filter((row) => !row.fresh).every((row) => row.rank === row.createdAt)).toBe(true);
});

test("paging through visits every reel once", async () => {
  vi.setSystemTime(T0 - 80 * HOUR_MS);
  const t = setup();
  const author = await signUp(t, "author");
  const posts: Id<"posts">[] = [];
  for (const hoursAgo of [80, 79, 78, 77, 3, 2, 1]) {
    vi.setSystemTime(T0 - hoursAgo * HOUR_MS);
    posts.push(await postReel(t, author));
  }
  await refreshAt(t, T0);
  expect((await reelRows(t)).filter((row) => row.fresh)).toHaveLength(3);

  const seen: Id<"posts">[] = [];
  let cursor: string | null = null;
  for (let pages = 0; pages < 4; pages += 1) {
    const result: FunctionReturnType<typeof api.reels.feed> = await t.query(api.reels.feed, { paginationOpts: { numItems: 3, cursor } });
    seen.push(...result.page.map((post) => post.postId));
    if (result.isDone) break;
    cursor = result.continueCursor;
  }
  expect(seen).toEqual(posts.toReversed());
});
