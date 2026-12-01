import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { setup, signUp, type TestAs } from "../test/helpers.testing";
import { baseScore } from "./score";

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse("2026-11-30T12:00:00.000Z");
const firstPage = { numItems: 12, cursor: null };

test("base weights match the specification", () => {
  expect(baseScore({ ageHours: 6, reactions: 89, comments: 2, reposts: 2, quality: 1 })).toBe(0.35);
  expect(baseScore({ ageHours: 0, reactions: 100_000, comments: 0, reposts: 0, quality: 0 })).toBe(0.5);
});

test("a newer post outranks an older one with equal engagement", () => {
  const signals = { reactions: 6, comments: 1, reposts: 2, quality: 0.5 };
  expect(baseScore({ ...signals, ageHours: 2 })).toBeGreaterThan(baseScore({ ...signals, ageHours: 9 }));
});

async function post(as: TestAs, text: string, visibility: "public" | "followers" | "private" = "public"): Promise<Id<"posts">> {
  return await as.mutation(api.posts.create, { type: "text", text, visibility });
}

describe("Explore", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW - 80 * HOUR);
  });
  afterEach(() => vi.useRealTimers());

  test("scores the last 72 hours and applies an author diversity cap of two per page", async () => {
    const t = setup();
    const alpha = await signUp(t, "alpha");
    const beta = await signUp(t, "beta");
    const viewer = await signUp(t, "viewer");
    const expired = await post(beta.as, "Expired");
    vi.setSystemTime(NOW - 2 * HOUR);
    const older = await post(beta.as, "Older");
    vi.setSystemTime(NOW - HOUR);
    const authored = [await post(alpha.as, "One"), await post(alpha.as, "Two"), await post(alpha.as, "Three")];
    await post(alpha.as, "For followers", "followers");
    vi.setSystemTime(NOW);
    await t.mutation(internal.discovery.scores.refreshPosts, {});

    const { page, isDone } = await viewer.as.query(api.feed.discover, { paginationOpts: firstPage });
    expect(isDone).toBe(true);
    expect(page).toHaveLength(3);
    expect(page.slice(0, 2).every(({ postId }) => authored.includes(postId))).toBe(true);
    expect(page[2]?.postId).toBe(older);
    expect(page.some(({ postId }) => postId === expired)).toBe(false);
    await alpha.as.mutation(api.posts.update, { postId: page[0]!.postId, visibility: "private" });
    await beta.as.mutation(api.blocks.block, { userId: viewer.userId });
    const after = await viewer.as.query(api.feed.discover, { paginationOpts: firstPage });
    expect(after.page.map(({ postId }) => postId)).not.toContain(page[0]!.postId);
    expect(after.page.map(({ postId }) => postId)).not.toContain(older);
    expect(after.page.every(({ visibility }) => visibility === "public")).toBe(true);
  });

  test("personalizes a page by following, second-degree follows and recently reacted-to tags", async () => {
    const t = setup();
    const viewer = await signUp(t, "viewer");
    const friend = await signUp(t, "friend");
    const connected = await signUp(t, "connected");
    const topic = await signUp(t, "topic");
    const other = await signUp(t, "different");

    const source = await post(other.as, "Previous research #music");
    vi.setSystemTime(NOW - 2 * HOUR);
    const directPost = await post(friend.as, "Followed account");
    const secondPost = await post(connected.as, "Second-degree account");
    const topicPost = await post(topic.as, "Music recap #music");
    vi.setSystemTime(NOW - HOUR);
    const recentPost = await post(other.as, "More recent, unrelated");
    await viewer.as.mutation(api.reactions.set, { postId: source, type: "like" });
    await viewer.as.mutation(api.follows.follow, { userId: friend.userId });
    await friend.as.mutation(api.follows.follow, { userId: connected.userId });
    vi.setSystemTime(NOW);
    await t.mutation(internal.discovery.scores.refreshPosts, {});

    const args = { paginationOpts: firstPage };
    const anonymous = await t.query(api.feed.discover, args);
    expect(anonymous.page[0]?.postId).toBe(recentPost);
    const { page } = await viewer.as.query(api.feed.discover, args);
    expect(page.slice(0, 2).map(({ postId }) => postId).sort()).toEqual([directPost, topicPost].sort());
    expect(page.slice(2).map(({ postId }) => postId)).toEqual([secondPost, recentPost]);
  });

  test("refreshes posts across batches and removes expired scores", async () => {
    const t = setup();
    const { userId } = await signUp(t, "author");
    vi.setSystemTime(NOW - HOUR);
    const createdAt = Date.now();
    await t.run(async (ctx) => {
      for (let i = 0; i < 43; i++) {
        await ctx.db.insert("posts", { authorId: userId, text: `Post ${i}`, type: "text", status: "published", visibility: "public", createdAt });
      }
    });
    vi.setSystemTime(NOW);
    await t.mutation(internal.discovery.scores.refreshPosts, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers, 10);
    const scores = () => t.run((ctx) => ctx.db.query("post_scores").withIndex("by_score").take(50));
    expect(await scores()).toHaveLength(43);
    const first = await t.query(api.feed.discover, { paginationOpts: firstPage });
    const second = await t.query(api.feed.discover, { paginationOpts: { ...firstPage, cursor: first.continueCursor } });
    expect(first.page).toHaveLength(2);
    expect(second.page).toHaveLength(2);
    expect(new Set([...first.page, ...second.page].map(({ postId }) => postId)).size).toBe(4);
    vi.setSystemTime(NOW + 72 * HOUR);
    await t.mutation(internal.discovery.scores.refreshPosts, {});
    expect((await t.query(api.feed.discover, { paginationOpts: firstPage })).page).toEqual([]);
    await t.finishAllScheduledFunctions(vi.runAllTimers, 10);
    expect(await scores()).toEqual([]);
  });

  test("ranks connected creators first, then by follower count, and drops a muted creator", async () => {
    const t = setup();
    const viewer = await signUp(t, "viewer");
    const friend = await signUp(t, "friend");
    const connected = await signUp(t, "connected");
    const popular = await signUp(t, "popular");
    const newcomer = await signUp(t, "newcomer");
    const supporter = await signUp(t, "supporter");
    await viewer.as.mutation(api.follows.follow, { userId: friend.userId });
    await friend.as.mutation(api.follows.follow, { userId: connected.userId });
    await supporter.as.mutation(api.follows.follow, { userId: popular.userId });
    await newcomer.as.mutation(api.follows.follow, { userId: popular.userId });
    await connected.as.mutation(api.follows.follow, { userId: popular.userId });
    await t.mutation(internal.discovery.scores.refreshCreators, {});

    expect((await t.query(api.discovery.recommendedCreators, { limit: 1 }))[0]?.userId).toBe(popular.userId);
    const results = await viewer.as.query(api.discovery.recommendedCreators, { limit: 4 });
    expect(results.map(({ userId }) => userId).slice(0, 2)).toEqual([connected.userId, popular.userId]);
    expect(results.map(({ userId }) => userId)).not.toContain(friend.userId);
    await viewer.as.mutation(api.mutes.mute, { userId: connected.userId });
    expect((await viewer.as.query(api.discovery.recommendedCreators, {})).map(({ userId }) => userId)).not.toContain(connected.userId);
  });

  test("trending live orders visible broadcasts by viewers and excludes a banned viewer's stream", async () => {
    const t = setup();
    const low = await signUp(t, "low");
    const high = await signUp(t, "high");
    const restricted = await signUp(t, "restricted");
    const viewer = await signUp(t, "viewer");
    const now = Date.now();
    const [lowSession, highSession] = await t.run(async (ctx) => {
      const create = async (userId: Id<"users">, viewers: number, visibility: "public" | "followers") => {
        const streamId = await ctx.db.insert("live_streams", {
          creatorId: userId, muxLiveStreamId: `live-${userId}`, muxSignedPlaybackId: "signed",
          createdAt: now, updatedAt: now,
        });
        return await ctx.db.insert("live_stream_sessions", {
          streamId, creatorId: userId, title: `Stream ${viewers}`, status: "live", visibility,
          listed: visibility === "public", chatMode: "open", slowModeSeconds: 0, startedAt: now,
          viewerCount: viewers, peakViewerCount: viewers, createdAt: now, updatedAt: now,
        });
      };
      await create(restricted.userId, 40, "followers");
      return [await create(low.userId, 4, "public"), await create(high.userId, 20, "public")];
    });
    expect((await t.query(api.discovery.trendingLive, {})).map(({ sessionId }) => sessionId)).toEqual([highSession, lowSession]);
    await t.run((ctx) => ctx.db.insert("live_stream_bans", {
      creatorId: high.userId, userId: viewer.userId, kind: "ban", createdAt: now,
    }));
    expect((await viewer.as.query(api.discovery.trendingLive, {})).map(({ sessionId }) => sessionId)).toEqual([lowSession]);
  });
});
