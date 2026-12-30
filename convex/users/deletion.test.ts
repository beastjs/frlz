import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import { seedToken } from "../apiTokens/fixtures.testing";
import { errorCode, setup, signUp } from "../test/helpers.testing";
import { IMAGE_UPLOAD_TTL_MS } from "../media/r2";
import { DELETION_BATCH } from "./deletionRows";
import { deletionServices } from "./deletionProvider";

const paginationOpts = { numItems: 20, cursor: null } as const;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("deletion hides the account and its posts before the scheduled purge runs", async () => {
  const t = setup();
  const owner = await signUp(t, "erase_me");
  const reader = await signUp(t, "reader");
  await reader.as.mutation(api.follows.follow, { userId: owner.userId });
  const postId = await owner.as.mutation(api.posts.create, { type: "text", text: "Vanishing orchid", visibility: "public" });
  await t.finishAllScheduledFunctions(vi.runAllTimers, 1000);
  const feed = () => reader.as.query(api.feed.following, { paginationOpts });
  expect((await feed()).page.map((post) => post.postId)).toContain(postId);
  expect(await t.query(api.search.users, { q: "erase_me" })).toHaveLength(1);
  expect(await t.query(api.search.posts, { q: "orchid" })).toHaveLength(1);
  expect(await errorCode(t.mutation(api.users.requestDeletion, { username: "erase_me" }))).toBe("UNAUTHENTICATED");
  expect(await errorCode(owner.as.mutation(api.users.requestDeletion, { username: "reader" }))).toBe("VALIDATION");

  await owner.as.mutation(api.users.requestDeletion, { username: "erase_me" });
  expect(await t.run((ctx) => ctx.db.get("users", owner.userId))).toMatchObject({ status: "deleted" });
  expect(await t.query(api.users.getByUsername, { username: "erase_me" })).toBeNull();
  expect(await owner.as.query(api.users.me, {})).toBeNull();
  expect(await t.query(api.search.users, { q: "erase_me" })).toEqual([]);
  expect(await t.query(api.search.posts, { q: "orchid" })).toEqual([]);
  expect((await feed()).page).toEqual([]);
  expect(await errorCode(owner.as.mutation(api.users.ensureCurrent, {}))).toBe("UNAUTHENTICATED");
});

test("purge removes owned rows in batches and preserves other people's content and counts", async () => {
  const t = setup();
  const owner = await signUp(t, "erase_me");
  const reader = await signUp(t, "reader");
  const image = vi.spyOn(deletionServices, "image").mockRejectedValueOnce(new Error("Temporary R2 outage")).mockResolvedValue(undefined);
  const video = vi.spyOn(deletionServices, "video").mockResolvedValue(undefined);
  const stream = vi.spyOn(deletionServices, "stream").mockResolvedValue(undefined);
  const firebase = vi.spyOn(deletionServices, "firebase").mockResolvedValue(undefined);

  await reader.as.mutation(api.follows.follow, { userId: owner.userId });
  await owner.as.mutation(api.follows.follow, { userId: reader.userId });
  const postId = await owner.as.mutation(api.posts.create, { type: "text", text: "Gone #orchid @reader", visibility: "public" });
  const keep = await reader.as.mutation(api.posts.create, { type: "text", text: "Keep this #fern @erase_me", visibility: "public" });
  const repostId = await reader.as.mutation(api.reposts.create, { postId });
  await owner.as.mutation(api.reposts.create, { postId: keep });
  await reader.as.mutation(api.bookmarks.add, { postId });
  await owner.as.mutation(api.bookmarks.add, { postId: keep });
  await owner.as.mutation(api.reactions.set, { postId: keep, type: "love" });
  await reader.as.mutation(api.reactions.set, { postId: keep, type: "clap" });
  await reader.as.mutation(api.reactions.set, { postId, type: "wow" });
  await reader.as.mutation(api.comments.create, { postId, text: "A comment on the deleted post" });
  const erasedComment = await owner.as.mutation(api.comments.create, { postId: keep, text: "Delete my comment" });
  const reply = await reader.as.mutation(api.comments.create, { postId: keep, parentId: erasedComment.commentId, text: "Keep this reply" });
  await owner.as.mutation(api.comments.like, { commentId: reply.commentId });
  await reader.as.mutation(api.comments.like, { commentId: erasedComment.commentId });
  await owner.as.mutation(api.reports.create, { targetType: "post", targetId: keep, reason: "other", details: "Owned report" });

  const { imageId } = await t.run(async (ctx) => {
    const createdAt = Date.now() - IMAGE_UPLOAD_TTL_MS;
    const imageId = await ctx.db.insert("media_assets", {
      ownerId: owner.userId, kind: "image", status: "ready", r2Key: "images/erase.jpg", contentType: "image/jpeg", size: 100, createdAt,
    });
    await ctx.db.insert("media_assets", {
      ownerId: owner.userId, kind: "video", status: "ready", muxAssetId: "owned-video", muxUploadId: "owned-upload",
      contentType: "video/mp4", size: 100, createdAt,
    });
    await ctx.db.insert("post_media", { postId, assetId: imageId, order: 0 });
    await ctx.db.insert("notification_preferences", { userId: owner.userId, type: "like", inApp: false });
    const streamId = await ctx.db.insert("live_streams", {
      creatorId: owner.userId, muxLiveStreamId: "owned-channel", muxSignedPlaybackId: "signed", createdAt, updatedAt: createdAt,
    });
    const sessionId = await ctx.db.insert("live_stream_sessions", {
      creatorId: owner.userId, streamId, title: "Gone broadcast", muxAssetId: "owned-replay",
      status: "ended", visibility: "public", chatMode: "open", slowModeSeconds: 0,
      viewerCount: 0, peakViewerCount: 1, createdAt, updatedAt: createdAt,
    });
    for (let i = 0; i <= DELETION_BATCH; i += 1) {
      await ctx.db.insert("live_stream_chat_messages", { sessionId, userId: reader.userId, username: "reader", content: `Message ${i}`, createdAt: createdAt + i });
    }
    return { imageId };
  });
  const removedToken = await seedToken(t, owner.userId);
  const keptToken = await seedToken(t, reader.userId);
  await owner.as.mutation(api.users.requestDeletion, { username: "erase_me" });
  expect((await t.run(ctx => ctx.db.get("api_tokens", removedToken)))?.revokedAt).toBeDefined();
  expect(await t.query(api.users.getByUsername, { username: "erase_me" })).toBeNull();
  await t.finishAllScheduledFunctions(vi.runAllTimers, 1000);
  expect((await t.run(ctx => ctx.db.query("api_tokens").collect())).map(row => row._id)).toEqual([keptToken]);

  expect(image).toHaveBeenCalledTimes(2);
  expect(image).toHaveBeenLastCalledWith("images/erase.jpg");
  expect(video).toHaveBeenCalledWith("owned-replay");
  expect(video).toHaveBeenCalledWith("owned-video", "owned-upload");
  expect(stream).toHaveBeenCalledExactlyOnceWith("owned-channel");
  expect(firebase).toHaveBeenCalledExactlyOnceWith("uid-erase_me");
  expect(firebase.mock.invocationCallOrder[0]).toBeGreaterThan(image.mock.invocationCallOrder[1]!);
  expect(firebase.mock.invocationCallOrder[0]).toBeGreaterThan(video.mock.invocationCallOrder.at(-1)!);
  const users = await t.run((ctx) => ctx.db.query("users").collect());
  expect(users.map((u) => u._id)).toEqual([reader.userId]);
  await t.run(async (ctx) => {
    expect(await ctx.db.get("posts", postId)).toBeNull();
    expect(await ctx.db.get("posts", repostId)).toBeNull();
    expect(await ctx.db.get("posts", keep)).not.toBeNull();
    expect(await ctx.db.get("comments", erasedComment.commentId)).toBeNull();
    const survivingReply = await ctx.db.get("comments", reply.commentId);
    expect(survivingReply).toMatchObject({ authorId: reader.userId, text: "Keep this reply", likeCount: 0 });
    expect(survivingReply?.parentId).toBeUndefined();
    expect(await ctx.db.get("media_assets", imageId)).toBeNull();
    for (const table of [
      "follows", "bookmarks", "comment_likes", "mentions", "notification_preferences",
      "post_media", "media_assets", "live_streams", "live_stream_sessions", "live_stream_chat_messages", "reports", "notifications",
    ] as const) {
      expect(await ctx.db.query(table).collect(), table).toEqual([]);
    }
    expect((await ctx.db.query("profiles").collect()).map((profile) => profile.userId)).toEqual([reader.userId]);
    expect((await ctx.db.query("feed_items").collect()).map((item) => item.postId)).toEqual([keep]);
    expect((await ctx.db.query("post_hashtags").collect()).map((row) => row.postId)).toEqual([keep]);
  });
  expect(await reader.as.query(api.reactions.summary, { postId: keep })).toMatchObject({ total: 1, byType: { love: 0, clap: 1 } });
  expect(await reader.as.query(api.follows.counts, { userId: reader.userId })).toEqual({ followers: 0, following: 0 });
  expect(await reader.as.query(api.posts.get, { postId: keep })).toMatchObject({ counts: { comments: 1, reposts: 0 } });
});

test("a deleted Firebase identity cannot recreate the account after purge", async () => {
  const t = setup();
  const owner = await signUp(t, "erase_me");
  const firebase = vi.spyOn(deletionServices, "firebase").mockResolvedValue(undefined);
  await owner.as.mutation(api.users.requestDeletion, { username: "erase_me" });
  await t.finishAllScheduledFunctions(vi.runAllTimers, 1000);
  expect(firebase).toHaveBeenCalledExactlyOnceWith("uid-erase_me");
  expect(await t.run((ctx) => ctx.db.get("users", owner.userId))).toBeNull();
  expect(await errorCode(owner.as.mutation(api.users.ensureCurrent, {}))).toBe("UNAUTHENTICATED");
  expect(await owner.as.query(api.users.me, {})).toBeNull();
  const replacement = await signUp(t, "different_uid", { claim: false });
  expect(replacement.userId).not.toBe(owner.userId);
  await replacement.as.mutation(api.profiles.claimUsername, { username: "erase_me", displayName: "New account" });
});
