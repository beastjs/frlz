import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import { errorCode, setup, signUp } from "../test/helpers.testing";

const NOW = Date.parse("2026-11-30T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const page = { paginationOpts: { numItems: 20, cursor: null } };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test("category seed is idempotent and preserves category IDs", async () => {
  const t = setup();
  await t.mutation(internal.categories.seed, {});
  const first = await t.query(api.categories.list, {});
  expect(first.map(({ slug, name }) => [slug, name])).toEqual([
    ["gaming", "Gaming"], ["music", "Music"], ["art", "Art"], ["finance", "Finance"],
    ["fitness", "Fitness"], ["education", "Education"], ["tech", "Tech"], ["irl", "IRL"],
    ["casino", "Casino"], ["code", "Code"],
  ]);
  await t.mutation(internal.categories.seed, {});
  expect(await t.query(api.categories.list, {})).toEqual(first);
});

test("hashtag page hides followers-only posts from strangers and honors visibility changes", async () => {
  const t = setup();
  const author = await signUp(t, "tagauthor");
  const follower = await signUp(t, "tagfollower");
  const stranger = await signUp(t, "tagstranger");
  const publicPost = await author.as.mutation(api.posts.create, { type: "text", text: "Public #Café", visibility: "public" });
  const restrictedPost = await author.as.mutation(api.posts.create, { type: "text", text: "Restricted #café", visibility: "followers" });
  await follower.as.mutation(api.follows.follow, { userId: author.userId });

  const args = { tag: "#CAFE\u0301", ...page };
  expect((await t.query(api.hashtags.posts, args)).page.map((post) => post.postId)).toEqual([publicPost]);
  expect((await stranger.as.query(api.hashtags.posts, args)).page.map((post) => post.postId)).toEqual([publicPost]);
  expect((await follower.as.query(api.hashtags.posts, args)).page.map((post) => post.postId)).toEqual([restrictedPost, publicPost]);
  await author.as.mutation(api.blocks.block, { userId: stranger.userId });
  expect((await stranger.as.query(api.hashtags.posts, args)).page).toEqual([]);
  await author.as.mutation(api.posts.remove, { postId: publicPost });
  expect((await t.query(api.hashtags.posts, args)).page).toEqual([]);
});

test("trending counts public posts only in the last 24 hours and drops posts narrowed later", async () => {
  vi.setSystemTime(NOW - DAY - 1000);
  const t = setup();
  const author = await signUp(t, "trendauthor");
  const privateAuthor = await signUp(t, "trendprivate", { isPrivate: true });
  vi.setSystemTime(NOW - DAY);
  await author.as.mutation(api.posts.create, { type: "text", text: "#old #music", visibility: "public" });
  vi.setSystemTime(NOW - DAY + 1);
  const boundary = await author.as.mutation(api.posts.create, { type: "text", text: "#music", visibility: "public" });
  vi.setSystemTime(NOW - 1000);
  const recent = await author.as.mutation(api.posts.create, { type: "text", text: "#Music #music #art", visibility: "public" });
  await author.as.mutation(api.posts.create, { type: "text", text: "#restricted", visibility: "followers" });
  await privateAuthor.as.mutation(api.posts.create, { type: "text", text: "#privateaccount", visibility: "public" });
  vi.setSystemTime(NOW);
  await t.mutation(internal.hashtags.advanceTrendingWindow, {});

  expect(await t.query(api.hashtags.trending, {})).toEqual([{ tag: "music", postCount: 2 }, { tag: "art", postCount: 1 }]);
  expect(await t.query(api.hashtags.trending, { limit: 1 })).toEqual([{ tag: "music", postCount: 2 }]);
  await author.as.mutation(api.posts.update, { postId: recent, visibility: "private" });
  expect(await author.as.query(api.hashtags.trending, {})).toEqual([{ tag: "music", postCount: 1 }]);

  vi.setSystemTime(NOW + 60_000);
  await t.mutation(internal.hashtags.advanceTrendingWindow, {});
  expect(await t.query(api.hashtags.trending, {})).toEqual([]);
  expect((await t.query(api.hashtags.posts, { tag: "music", ...page })).page.map((post) => post.postId)).toContain(boundary);
});

test("preparing a category lists its live broadcast and public replay in that category only", async () => {
  const t = setup();
  const creator = await signUp(t, "musiccreator");
  const viewer = await signUp(t, "musicviewer");
  await t.mutation(internal.categories.seed, {});
  const [gaming, music] = await t.query(api.categories.list, {});
  const now = Date.now();
  const muxStream = "category-test-stream";
  const muxAsset = "category-test-asset";
  const streamId = await t.run((ctx) => ctx.db.insert("live_streams", {
    creatorId: creator.userId,
    muxLiveStreamId: muxStream,
    muxSignedPlaybackId: "category-test-signed-id",
    createdAt: now,
    updatedAt: now,
  }));
  const prepare = { title: "Piano practice", visibility: "public" as const, categoryId: music!._id };
  await t.run((ctx) => ctx.db.delete("categories", gaming!._id));
  expect(await errorCode(creator.as.mutation(api.live.prepareSession, { ...prepare, categoryId: gaming!._id }))).toBe("VALIDATION");
  await t.mutation(internal.categories.seed, {});
  const newGaming = await t.query(api.categories.bySlug, { slug: "gaming" });
  const { sessionId } = await creator.as.mutation(api.live.prepareSession, prepare);
  expect((await t.query(api.live.listLive, { categoryId: music!._id, ...page })).page).toEqual([]);

  const processMuxEvent = async (type: string, at: number, data: { id: string } & Record<string, unknown>) => {
    const eventId = await t.run((ctx) => ctx.db.insert("webhook_events", {
      provider: "mux",
      eventId: type,
      type,
      objectId: data.id,
      occurredAt: at,
      receivedAt: at,
      payload: JSON.stringify({ data }),
    }));
    await t.mutation(internal.live.webhooks.process, { eventId });
  };
  await processMuxEvent("video.live_stream.active", now + 1000, { id: muxStream, status: "active", active_asset_id: muxAsset });
  expect((await t.query(api.live.listLive, { categoryId: music!._id, ...page })).page).toMatchObject([{ sessionId, title: prepare.title }]);
  expect((await t.query(api.live.listLive, { categoryId: newGaming!._id, ...page })).page).toEqual([]);

  await creator.as.mutation(api.live.updateSession, { sessionId, categoryId: null });
  expect((await t.query(api.live.listLive, { categoryId: music!._id, ...page })).page).toEqual([]);
  await creator.as.mutation(api.live.updateSession, { sessionId, categoryId: music!._id });
  await processMuxEvent("video.live_stream.idle", now + 2000, { id: muxStream, status: "idle" });
  await processMuxEvent("video.asset.live_stream_completed", now + 3000, {
    id: muxAsset, live_stream_id: muxStream, status: "ready", playback_ids: [{ id: "signed-replay", policy: "signed" }],
  });
  await t.run((ctx) => ctx.db.insert("live_stream_sessions", {
    streamId, creatorId: creator.userId, categoryId: music!._id, title: "Restricted recording",
    status: "ended", visibility: "followers", replayStatus: "ready", replaySignedPlaybackId: "restricted-replay",
    chatMode: "open", slowModeSeconds: 0, viewerCount: 0, peakViewerCount: 0,
    startedAt: now, endedAt: now + 4000, createdAt: now, updatedAt: now,
  }));
  expect((await t.query(api.live.listLive, { categoryId: music!._id, ...page })).page).toEqual([]);
  expect((await t.query(api.categories.replays, { categoryId: music!._id, ...page })).page).toMatchObject([{ sessionId }]);
  expect((await t.query(api.categories.replays, { categoryId: newGaming!._id, ...page })).page).toEqual([]);
  await creator.as.mutation(api.blocks.block, { userId: viewer.userId });
  expect((await viewer.as.query(api.categories.replays, { categoryId: music!._id, ...page })).page).toEqual([]);
});
