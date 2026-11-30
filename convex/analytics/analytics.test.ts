import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { errorCode, setup, signUp, type Test } from "../test/helpers.testing";

const NOW = Date.parse("2026-11-27T12:00:00Z");
const DAY = 86_400_000;
const START = NOW - 65_000;
const END = NOW - 5_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START - 20_000);
});
afterEach(() => vi.useRealTimers());

async function session(t: Test, creatorId: Id<"users">, start = START, end = END) {
  return await t.run(async (ctx) => {
    const streamId = await ctx.db.insert("live_streams", {
      creatorId, muxLiveStreamId: "analytics-" + start, muxSignedPlaybackId: "signed", createdAt: start, updatedAt: start,
    });
    return await ctx.db.insert("live_stream_sessions", {
      streamId, creatorId, title: "Analytics test", status: "live", visibility: "public",
      chatMode: "open", slowModeSeconds: 0, viewerCount: 0, peakViewerCount: 19,
      createdAt: start - 1000, updatedAt: start, startedAt: start, endedAt: end,
    });
  });
}

test("session stats count chat and reactions only inside the session window", async () => {
  const t = setup();
  const creator = await signUp(t, "creator_one");
  const viewer = await signUp(t, "viewer");
  const sessionId = await session(t, creator.userId);
  const elsewhere = await session(t, creator.userId, START + 1);
  for (const [time, id, text] of [
    [START - 10_000, sessionId, "Before"], [START, sessionId, "At start"],
    [END - 8_000, elsewhere, "Another session"], [END - 4_000, sessionId, "Before end"], [END, sessionId, "At end"],
  ] as const) {
    vi.setSystemTime(time);
    await viewer.as.mutation(api.chat.send, { sessionId: id, content: text });
    await viewer.as.mutation(api.reactions.sendLive, { sessionId: id, reaction: "clap" });
  }
  vi.setSystemTime(NOW);
  await t.run((ctx) => ctx.db.patch("live_stream_sessions", sessionId, { status: "ended" }));
  expect(await creator.as.action(api.analytics.sessionStats, { sessionId })).toMatchObject({
    sessionId, durationMs: 60_000, peakViewers: 19, chatMessages: 2, reactions: 2, newFollowers: 0,
  });
  expect(await errorCode(viewer.as.action(api.analytics.sessionStats, { sessionId }))).toBe("NOT_FOUND");
  expect(await errorCode(t.action(api.analytics.sessionStats, { sessionId }))).toBe("UNAUTHENTICATED");
});

test("new followers are counted only during the stream and for its creator", async () => {
  const t = setup();
  const creator = await signUp(t, "creator_one");
  const other = await signUp(t, "other");
  const sessionId = await session(t, creator.userId);
  for (const [index, time] of [START - 10_000, START, END - 1_000, END, END + 1_000].entries()) {
    const { as } = await signUp(t, `viewer_${index}`);
    vi.setSystemTime(time);
    await as.mutation(api.follows.follow, { userId: creator.userId });
    await as.mutation(api.follows.follow, { userId: other.userId });
  }
  vi.setSystemTime(NOW);
  await t.run((ctx) => ctx.db.patch("live_stream_sessions", sessionId, { status: "ended" }));
  expect(await creator.as.action(api.analytics.sessionStats, { sessionId })).toMatchObject({ newFollowers: 2 });
});

test("overview summarizes completed streams for the selected period", async () => {
  vi.setSystemTime(NOW);
  const t = setup();
  const creator = await signUp(t, "creator_one");
  const stranger = await signUp(t, "stranger");
  const recent = await session(t, creator.userId);
  const older = await session(t, creator.userId, NOW - 15 * DAY - 120_000, NOW - 15 * DAY);
  const outside = await session(t, creator.userId, NOW - 35 * DAY - 60_000, NOW - 35 * DAY);
  const theirs = await session(t, stranger.userId, START + 500);
  await t.run(async (ctx) => {
    for (const id of [recent, older, outside, theirs]) await ctx.db.patch("live_stream_sessions", id, { status: "ended" });
    await ctx.db.patch("live_stream_sessions", older, { peakViewerCount: 8 });
  });
  const week = await creator.as.action(api.analytics.creatorOverview, { days: 7 });
  expect(week.totals).toMatchObject({ broadcasts: 1, durationMs: 60_000, peakViewers: 19 });
  expect(week.sessions.map((row) => row.sessionId)).toEqual([recent]);
  const month = await creator.as.action(api.analytics.creatorOverview, { days: 30 });
  expect(month.totals).toMatchObject({ broadcasts: 2, durationMs: 180_000, peakViewers: 19 });
  expect(month.sessions.map((row) => row.sessionId)).toEqual([recent, older]);
});

test("overview totals include later pages of broadcasts", async () => {
  vi.setSystemTime(NOW);
  const t = setup();
  const creator = await signUp(t, "creator_one");
  const sessions: Id<"live_stream_sessions">[] = [];
  for (let index = 0; index < 12; index += 1) {
    sessions.push(await session(t, creator.userId, START - index * DAY / 3, END - index * DAY / 3));
  }
  await t.run(async (ctx) => {
    for (const id of sessions) await ctx.db.patch("live_stream_sessions", id, { status: "ended" });
  });
  const first = await creator.as.action(api.analytics.creatorOverview, { days: 7 });
  expect(first.totals.broadcasts).toBe(sessions.length);
  expect(first.sessions.map((row) => row.sessionId)).toEqual(sessions.slice(0, 10));
  expect(first.cursor).not.toBeNull();
  const next = await creator.as.action(api.analytics.creatorSessions, { days: 7, asOf: first.asOf, cursor: first.cursor! });
  expect(next.sessions.map((row) => row.sessionId)).toEqual(sessions.slice(10));
  expect(next.cursor).toBeNull();
});
