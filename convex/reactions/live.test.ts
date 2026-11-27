// Live reactions (Task 18): reactions.sendLive and reactions.liveTotals.
//
// Signed in only, on a broadcast you may watch that is on air. A block or a private
// session is NOT_FOUND to send and null to read, exactly like a missing one. Fake timers
// drive the liveReaction token bucket (5 per second, capacity 5).
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { ErrorData } from "../lib/errors";
import { isListed } from "../live/status";
import { errorCode, setup, signUp, type Test, type TestAs } from "../test/helpers.testing";
import { isLiveReactionType, LIVE_REACTION_TYPES } from "./liveRules";

const T0 = Date.parse("2026-11-27T12:00:00.000Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});

afterEach(() => {
  vi.useRealTimers();
});

const advance = (ms: number) => vi.setSystemTime(Date.now() + ms);

type SessionFields = Partial<Omit<Doc<"live_stream_sessions">, "_id" | "_creationTime">>;

let channels = 0;

async function broadcast(t: Test, fields: SessionFields = {}, username = `creator_${++channels}`) {
  const creator = await signUp(t, username);
  const sessionId = await t.run(async (ctx) => {
    const streamId = await ctx.db.insert("live_streams", {
      creatorId: creator.userId,
      muxLiveStreamId: `mux-${username}`,
      muxSignedPlaybackId: `mux-${username}-signed`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    const status = fields.status ?? "live";
    const visibility = fields.visibility ?? "public";
    return await ctx.db.insert("live_stream_sessions", {
      streamId,
      creatorId: creator.userId,
      title: "Reaction test",
      chatMode: "open",
      slowModeSeconds: 0,
      viewerCount: 0,
      peakViewerCount: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      ...(status === "waiting" ? {} : { startedAt: Date.now() - 60_000 }),
      ...fields,
      status,
      visibility,
      listed: isListed(status, visibility),
    });
  });
  return { creator, sessionId };
}

const react = (as: TestAs | Test, sessionId: Id<"live_stream_sessions">, reaction: string) =>
  as.mutation(api.reactions.sendLive, { sessionId, reaction });

async function errorData(promise: Promise<unknown>): Promise<ErrorData> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(ConvexError);
    return (err as ConvexError<ErrorData>).data;
  }
  throw new Error("expected the promise to reject");
}

describe("reactions.sendLive", () => {
  test("rejects non-live reaction types", async () => {
    const t = setup();
    const { sessionId } = await broadcast(t);
    const viewer = await signUp(t, "viewer_one");
    for (const reaction of ["like", "laugh", "wow", "", "LOVE", "love ", "constructor", "__proto__"]) {
      expect(await errorCode(react(viewer.as, sessionId, reaction))).toBe("VALIDATION");
    }
    expect(await viewer.as.query(api.reactions.liveTotals, { sessionId })).toEqual({ love: 0, fire: 0, clap: 0 });
    expect(LIVE_REACTION_TYPES).toEqual(["love", "fire", "clap"]);
    expect(isLiveReactionType("fire")).toBe(true);
    expect(isLiveReactionType("toString")).toBe(false);
  });

  test("rejects when session not live", async () => {
    const t = setup();
    const viewer = await signUp(t, "viewer_one");
    for (const status of ["waiting", "connecting", "ended", "failed"] as const) {
      const { sessionId } = await broadcast(t, { status, ...(status === "ended" || status === "failed" ? { endedAt: T0 } : {}) });
      const data = await errorData(react(viewer.as, sessionId, "love"));
      expect(data.code).toBe("FORBIDDEN");
      expect(data.message).toBe("Reactions are closed");
    }
    // Reconnecting is still on air.
    const { sessionId } = await broadcast(t, { status: "reconnecting" });
    await react(viewer.as, sessionId, "clap");
    expect(await viewer.as.query(api.reactions.liveTotals, { sessionId })).toEqual({ love: 0, fire: 0, clap: 1 });
  });

  test("needs watch access: NOT_FOUND, FORBIDDEN or BANNED, never why it's hidden", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t);
    expect(await errorCode(react(t, sessionId, "love"))).toBe("UNAUTHENTICATED");
    const blocked = await signUp(t, "blocked_one");
    const blocker = await signUp(t, "blocker_one");
    await creator.as.mutation(api.blocks.block, { userId: blocked.userId });
    await blocker.as.mutation(api.blocks.block, { userId: creator.userId });
    expect(await errorCode(react(blocked.as, sessionId, "love"))).toBe("NOT_FOUND");
    expect(await errorCode(react(blocker.as, sessionId, "love"))).toBe("NOT_FOUND");
    const priv = await broadcast(t, { visibility: "private" });
    expect(await errorCode(react(blocked.as, priv.sessionId, "love"))).toBe("NOT_FOUND");
    // Hidden comes before "not live": a hidden ended broadcast doesn't say it ended.
    const hiddenEnded = await broadcast(t, { visibility: "private", status: "ended", endedAt: T0 });
    expect(await errorCode(react(blocked.as, hiddenEnded.sessionId, "love"))).toBe("NOT_FOUND");
    const followers = await broadcast(t, { visibility: "followers" });
    expect(await errorCode(react(blocked.as, followers.sessionId, "love"))).toBe("FORBIDDEN");
    const banned = await signUp(t, "banned_one");
    await t.run((ctx) => ctx.db.insert("live_stream_bans", { creatorId: creator.userId, userId: banned.userId, createdAt: Date.now() }));
    expect(await errorCode(react(banned.as, sessionId, "love"))).toBe("BANNED");
    expect(await creator.as.query(api.reactions.liveTotals, { sessionId })).toEqual({ love: 0, fire: 0, clap: 0 });
    // The creator may react to their own broadcast.
    await react(creator.as, sessionId, "fire");
    expect(await creator.as.query(api.reactions.liveTotals, { sessionId })).toEqual({ love: 0, fire: 1, clap: 0 });
  });

  test("rate limited at 6/s", async () => {
    const t = setup();
    const { sessionId } = await broadcast(t);
    const viewer = await signUp(t, "viewer_one");
    for (let i = 0; i < 5; i += 1) await react(viewer.as, sessionId, "love");
    const data = await errorData(react(viewer.as, sessionId, "fire"));
    expect(data.code).toBe("RATE_LIMITED");
    // One token comes back every 200 ms.
    expect(data.retryAfter).toBeGreaterThan(0);
    expect(data.retryAfter).toBeLessThanOrEqual(200);
    expect(await viewer.as.query(api.reactions.liveTotals, { sessionId })).toEqual({ love: 5, fire: 0, clap: 0 });
    // The bucket is per user, not per session.
    const other = await signUp(t, "viewer_two");
    await react(other.as, sessionId, "fire");
    const elsewhere = await broadcast(t);
    expect(await errorCode(react(viewer.as, elsewhere.sessionId, "clap"))).toBe("RATE_LIMITED");
    // retryAfter later a token is back (a few ms of margin for the fake clock's drift).
    advance(data.retryAfter! + 10);
    await react(viewer.as, sessionId, "fire");
    // A full second refills the bucket (plus a little: the fake clock drifts a ms per call).
    advance(1100);
    for (let i = 0; i < 5; i += 1) await react(viewer.as, sessionId, "clap");
    expect(await errorCode(react(viewer.as, sessionId, "clap"))).toBe("RATE_LIMITED");
  });
});

describe("reactions.liveTotals", () => {
  test("totals sum per type", async () => {
    const t = setup();
    const { sessionId } = await broadcast(t);
    const other = await broadcast(t);
    const one = await signUp(t, "viewer_one");
    const two = await signUp(t, "viewer_two");
    for (const reaction of ["love", "love", "fire"]) await react(one.as, sessionId, reaction);
    for (const reaction of ["love", "clap", "clap", "clap"]) await react(two.as, sessionId, reaction);
    await react(two.as, other.sessionId, "fire");
    expect(await one.as.query(api.reactions.liveTotals, { sessionId })).toEqual({ love: 3, fire: 1, clap: 3 });
    // Signed out, a public broadcast's totals still read.
    expect(await t.query(api.reactions.liveTotals, { sessionId })).toEqual({ love: 3, fire: 1, clap: 3 });
    expect(await t.query(api.reactions.liveTotals, { sessionId: other.sessionId })).toEqual({ love: 0, fire: 1, clap: 0 });
    // They stay readable once the broadcast is over (the replay page), but take no more.
    await t.run((ctx) => ctx.db.patch("live_stream_sessions", sessionId, { status: "ended", endedAt: Date.now(), listed: false }));
    expect(await t.query(api.reactions.liveTotals, { sessionId })).toEqual({ love: 3, fire: 1, clap: 3 });
  });

  test("liveTotals null without access", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t);
    const fan = await signUp(t, "fan_one");
    await react(fan.as, sessionId, "love");
    const blocked = await signUp(t, "blocked_one");
    await creator.as.mutation(api.blocks.block, { userId: blocked.userId });
    expect(await blocked.as.query(api.reactions.liveTotals, { sessionId })).toBeNull();
    const priv = await broadcast(t, { visibility: "private" });
    expect(await t.query(api.reactions.liveTotals, { sessionId: priv.sessionId })).toBeNull();
    expect(await fan.as.query(api.reactions.liveTotals, { sessionId: priv.sessionId })).toBeNull();
    const followers = await broadcast(t, { visibility: "followers" });
    expect(await t.query(api.reactions.liveTotals, { sessionId: followers.sessionId })).toBeNull();
    expect(await fan.as.query(api.reactions.liveTotals, { sessionId: followers.sessionId })).toBeNull();
    const banned = await signUp(t, "banned_one");
    await t.run((ctx) => ctx.db.insert("live_stream_bans", { creatorId: creator.userId, userId: banned.userId, createdAt: Date.now() }));
    expect(await banned.as.query(api.reactions.liveTotals, { sessionId })).toBeNull();
    // A missing session reads the same.
    const missing = await t.run(async (ctx) => {
      const { _id, _creationTime, ...copy } = (await ctx.db.get("live_stream_sessions", sessionId))!;
      const id = await ctx.db.insert("live_stream_sessions", copy);
      await ctx.db.delete("live_stream_sessions", id);
      return id;
    });
    expect(await fan.as.query(api.reactions.liveTotals, { sessionId: missing })).toBeNull();
    // The creator and an admin still read their totals.
    expect(await creator.as.query(api.reactions.liveTotals, { sessionId: priv.sessionId })).toBeNull();
    expect(await priv.creator.as.query(api.reactions.liveTotals, { sessionId: priv.sessionId })).toEqual({ love: 0, fire: 0, clap: 0 });
  });
});
