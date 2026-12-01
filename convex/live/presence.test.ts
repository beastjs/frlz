// Viewers (Task 18): live.heartbeat, live.leave and the snapshotViewerCounts cron.
//
// The Presence component's own timeout is not tested here (M22): snapshot tests stub
// `viewerPresence.count`, and the heartbeat tests use the real component only to check
// who counts (one per signed-in user, one per anonymous tab). Never reveal a block or a
// private session: both are NOT_FOUND, like a missing session.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { errorCode, setup, signUp, type Test, type TestAs } from "../test/helpers.testing";
import { HEARTBEAT_INTERVAL_MS, PRESENCE_TIMEOUT_MS, SNAPSHOT_PAGE, viewerPresence } from "./presence";
import { isListed } from "./status";
import { VIEWER_COUNT_CAP } from "./viewerRules";

const T0 = Date.parse("2026-11-27T12:00:00.000Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type SessionFields = Partial<Omit<Doc<"live_stream_sessions">, "_id" | "_creationTime">>;

let channels = 0;

/** A creator with a channel and one session (inserted directly: no Mux here). */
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
      title: "Viewer test",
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
  return { creator, sessionId, muxLiveStreamId: `mux-${username}` };
}

async function sessionOf(t: Test, sessionId: Id<"live_stream_sessions">): Promise<Doc<"live_stream_sessions">> {
  return (await t.run((ctx) => ctx.db.get("live_stream_sessions", sessionId)))!;
}

/** The number Presence reports for a session now (the real component). */
async function realCount(t: Test, sessionId: Id<"live_stream_sessions">): Promise<number> {
  return (await t.run((ctx) => viewerPresence.count(ctx, sessionId))).count;
}

async function roomSize(t: Test, sessionId: Id<"live_stream_sessions">): Promise<number> {
  return await t.run((ctx) => viewerPresence.roomSize(ctx, sessionId));
}

/** Stubs Presence's count: `counts` decides what each session has (never over the cap). */
function stubCounts(counts: Map<Id<"live_stream_sessions">, number>) {
  return vi
    .spyOn(viewerPresence, "count")
    .mockImplementation(async (_ctx, sessionId) => ({ count: counts.get(sessionId) ?? 0, capped: false }));
}

/**
 * Runs what is due now: the snapshot's per-session mutations (scheduled at 0 ms, which
 * convex-test measures from a transaction clock a few ms ahead) and any continuation.
 * Presence's own worker waits on a 1 s debounce, so it never runs here.
 */
async function runDueNow(t: Test): Promise<void> {
  for (let round = 0; round < 6; round += 1) {
    vi.advanceTimersByTime(10);
    await t.finishInProgressScheduledFunctions();
  }
}

/** One cron tick: the pass over sessions on air, then each session's own snapshot. */
async function snapshot(t: Test): Promise<void> {
  await t.mutation(internal.live.presence.snapshotViewerCounts, {});
  await runDueNow(t);
}

/** One session's snapshot on its own, with how many documents its transaction wrote. */
async function snapshotOne(t: Test, sessionId: Id<"live_stream_sessions">): Promise<{ written: boolean; documentsWritten: number }> {
  return await t.run(async (ctx) => {
    const written: boolean = await ctx.runMutation(internal.live.presence.snapshotSession, { sessionId });
    const metrics = await ctx.meta.getTransactionMetrics();
    return { written, documentsWritten: metrics.documentsWritten.used };
  });
}

const beat = (as: TestAs | Test, sessionId: Id<"live_stream_sessions">, sessionToken: string) =>
  as.mutation(api.live.heartbeat, { sessionId, sessionToken });
const leave = (as: TestAs | Test, sessionId: Id<"live_stream_sessions">, sessionToken: string) =>
  as.mutation(api.live.leave, { sessionId, sessionToken });

const TAB_A = "tab-aaaaaaaaaaaaaaaa";
const TAB_B = "tab-bbbbbbbbbbbbbbbb";
const TAB_C = "tab-cccccccccccccccc";

describe("snapshotViewerCounts", () => {
  test("snapshot only raises peak", async () => {
    const t = setup();
    const { sessionId } = await broadcast(t);
    const counts = new Map([[sessionId, 5]]);
    stubCounts(counts);
    await snapshot(t);
    expect(await sessionOf(t, sessionId)).toMatchObject({ viewerCount: 5, peakViewerCount: 5 });
    counts.set(sessionId, 3);
    await snapshot(t);
    expect(await sessionOf(t, sessionId)).toMatchObject({ viewerCount: 3, peakViewerCount: 5 });
    counts.set(sessionId, 7);
    await snapshot(t);
    expect(await sessionOf(t, sessionId)).toMatchObject({ viewerCount: 7, peakViewerCount: 7 });
  });

  test("snapshot ignores ended sessions", async () => {
    const t = setup();
    const ended = await broadcast(t, { status: "ended", endedAt: T0, viewerCount: 0, peakViewerCount: 4 });
    const failed = await broadcast(t, { status: "failed", endedAt: T0 });
    const waiting = await broadcast(t, { status: "waiting" });
    const connecting = await broadcast(t, { status: "connecting" });
    const reconnecting = await broadcast(t, { status: "reconnecting" });
    const live = await broadcast(t, { status: "live" });
    const all = [ended, failed, waiting, connecting, reconnecting, live].map((b) => b.sessionId);
    const spy = stubCounts(new Map(all.map((id) => [id, 9])));
    await snapshot(t);
    // Only sessions on air are counted at all.
    expect(new Set(spy.mock.calls.map((call) => call[1]))).toEqual(new Set([reconnecting.sessionId, live.sessionId]));
    expect(await sessionOf(t, ended.sessionId)).toMatchObject({ viewerCount: 0, peakViewerCount: 4 });
    expect(await sessionOf(t, failed.sessionId)).toMatchObject({ viewerCount: 0, peakViewerCount: 0 });
    expect(await sessionOf(t, waiting.sessionId)).toMatchObject({ viewerCount: 0, peakViewerCount: 0 });
    expect(await sessionOf(t, connecting.sessionId)).toMatchObject({ viewerCount: 0, peakViewerCount: 0 });
    expect(await sessionOf(t, reconnecting.sessionId)).toMatchObject({ viewerCount: 9, peakViewerCount: 9 });
    expect(await sessionOf(t, live.sessionId)).toMatchObject({ viewerCount: 9, peakViewerCount: 9 });
  });

  test("snapshot writes nothing when the count is unchanged", async () => {
    const t = setup();
    const a = await broadcast(t, { viewerCount: 4, peakViewerCount: 6 });
    const b = await broadcast(t, { status: "reconnecting", viewerCount: 2, peakViewerCount: 2 });
    const counts = new Map([
      [a.sessionId, 4],
      [b.sessionId, 2],
    ]);
    stubCounts(counts);
    // Nothing changed: not a single document is written, so no viewer's query re-runs.
    expect(await snapshotOne(t, a.sessionId)).toEqual({ written: false, documentsWritten: 0 });
    expect(await snapshotOne(t, b.sessionId)).toEqual({ written: false, documentsWritten: 0 });
    // A count that went down under the peak writes viewerCount alone: one document.
    counts.set(a.sessionId, 5);
    expect(await snapshotOne(t, a.sessionId)).toEqual({ written: true, documentsWritten: 1 });
    expect(await sessionOf(t, a.sessionId)).toMatchObject({ viewerCount: 5, peakViewerCount: 6 });
    // And the next unchanged round writes nothing again.
    expect(await snapshotOne(t, a.sessionId)).toEqual({ written: false, documentsWritten: 0 });
    // The pass over sessions writes no session either: only the per-session jobs it schedules.
    const before = await sessionOf(t, b.sessionId);
    await snapshot(t);
    expect(await sessionOf(t, b.sessionId)).toEqual(before);
  });

  test("count excludes viewers silent > 30 s", async () => {
    // The component drops a tab that misses heartbeats for 2.5 intervals (25 s), so a
    // viewer silent for 30 s is gone from its count. That timeout is the component's own
    // (M22); here the stub plays it and our snapshot must follow it down.
    expect(HEARTBEAT_INTERVAL_MS).toBe(10_000);
    expect(PRESENCE_TIMEOUT_MS).toBeLessThanOrEqual(30_000);
    const t = setup();
    const { sessionId } = await broadcast(t);
    const lastBeat = new Map<string, number>([
      ["a", T0],
      ["b", T0],
      ["c", T0],
    ]);
    vi.spyOn(viewerPresence, "count").mockImplementation(async () => ({
      count: [...lastBeat.values()].filter((at) => Date.now() - at < PRESENCE_TIMEOUT_MS).length,
      capped: false,
    }));
    await snapshot(t);
    expect(await sessionOf(t, sessionId)).toMatchObject({ viewerCount: 3, peakViewerCount: 3 });
    // a and b keep beating; c goes quiet.
    for (let step = 0; step < 3; step += 1) {
      vi.setSystemTime(Date.now() + HEARTBEAT_INTERVAL_MS);
      lastBeat.set("a", Date.now());
      lastBeat.set("b", Date.now());
    }
    expect(Date.now() - lastBeat.get("c")!).toBeGreaterThanOrEqual(30_000);
    await snapshot(t);
    expect(await sessionOf(t, sessionId)).toMatchObject({ viewerCount: 2, peakViewerCount: 3 });
  });

  test("continues over every session on air, a page at a time, one session per transaction", async () => {
    const t = setup();
    const { creator, sessionId: first } = await broadcast(t);
    const ids: Id<"live_stream_sessions">[] = [first];
    await t.run(async (ctx) => {
      const template = (await ctx.db.get("live_stream_sessions", first))!;
      const { _id, _creationTime, ...copy } = template;
      for (let i = 1; i < SNAPSHOT_PAGE + 3; i += 1) {
        const status = i % 3 === 0 ? "reconnecting" : "live";
        ids.push(await ctx.db.insert("live_stream_sessions", { ...copy, creatorId: creator.userId, status }));
      }
    });
    stubCounts(new Map(ids.map((id, i) => [id, i + 1])));
    await snapshot(t);
    for (const [i, id] of ids.entries()) expect((await sessionOf(t, id)).viewerCount).toBe(i + 1);
  });

  test("one room failing doesn't hold up the others", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const t = setup();
    const busy = await broadcast(t);
    const calm = await broadcast(t);
    vi.spyOn(viewerPresence, "count").mockImplementation(async (_ctx, sessionId) => {
      if (sessionId === busy.sessionId) throw new Error("too busy");
      return { count: 4, capped: false };
    });
    await snapshot(t);
    expect((await sessionOf(t, calm.sessionId)).viewerCount).toBe(4);
    expect((await sessionOf(t, busy.sessionId)).viewerCount).toBe(0);
  });

  test("a room over the cap is stored just over it, which reads as 5K+", async () => {
    const t = setup();
    const { sessionId } = await broadcast(t);
    vi.spyOn(viewerPresence, "count").mockImplementation(async () => ({ count: VIEWER_COUNT_CAP, capped: true }));
    await snapshot(t);
    expect(await sessionOf(t, sessionId)).toMatchObject({ viewerCount: VIEWER_COUNT_CAP + 1, peakViewerCount: VIEWER_COUNT_CAP + 1 });
    // Exactly at the cap is exact.
    vi.spyOn(viewerPresence, "count").mockImplementation(async () => ({ count: VIEWER_COUNT_CAP, capped: false }));
    await snapshot(t);
    expect(await sessionOf(t, sessionId)).toMatchObject({ viewerCount: VIEWER_COUNT_CAP, peakViewerCount: VIEWER_COUNT_CAP + 1 });
  });
});

describe("ending a session", () => {
  test("ending a session clears its room and zeroes viewerCount", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t);
    const one = await signUp(t, "viewer_one");
    const two = await signUp(t, "viewer_two");
    await beat(one.as, sessionId, TAB_A);
    await beat(two.as, sessionId, TAB_B);
    await beat(t, sessionId, TAB_C);
    expect(await realCount(t, sessionId)).toBe(3);
    await snapshot(t);
    expect(await sessionOf(t, sessionId)).toMatchObject({ viewerCount: 3, peakViewerCount: 3 });

    await creator.as.mutation(internal.live.channel.markEnded, { sessionId, onlyIfWaiting: false });
    expect(await sessionOf(t, sessionId)).toMatchObject({ status: "ended", viewerCount: 0, peakViewerCount: 3 });
    expect(await realCount(t, sessionId)).toBe(0);
    // Nobody rejoins a finished broadcast.
    expect(await errorCode(beat(one.as, sessionId, TAB_A))).toBe("FORBIDDEN");
    expect(await realCount(t, sessionId)).toBe(0);
    // A late leave doesn't leave anything behind in the cleared room either.
    await leave(two.as, sessionId, TAB_B);
    expect(await roomSize(t, sessionId)).toBe(0);
  });

  test("the webhook's idle ends it the same way", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const t = setup();
    const { sessionId, muxLiveStreamId } = await broadcast(t, { lastEventAt: T0 - 1000, lastEvent: "active" });
    const viewer = await signUp(t, "viewer_one");
    await beat(viewer.as, sessionId, TAB_A);
    await snapshot(t);
    const eventId = await t.run((ctx) =>
      ctx.db.insert("webhook_events", {
        provider: "mux",
        eventId: "evt-idle",
        type: "video.live_stream.idle",
        objectId: muxLiveStreamId,
        occurredAt: T0,
        payload: JSON.stringify({ data: { id: muxLiveStreamId, status: "idle" } }),
        receivedAt: T0,
      }),
    );
    await t.mutation(internal.live.webhooks.process, { eventId });
    expect(await sessionOf(t, sessionId)).toMatchObject({ status: "ended", viewerCount: 0, peakViewerCount: 1 });
    expect(await realCount(t, sessionId)).toBe(0);
  });

  test("a dropped connection that expires clears its room too", async () => {
    const t = setup();
    const { sessionId } = await broadcast(t, { status: "connecting", lastEventAt: T0, lastEvent: "disconnected", viewerCount: 2 });
    const viewer = await signUp(t, "viewer_one");
    // Viewers may wait on a broadcast that hasn't started.
    await beat(viewer.as, sessionId, TAB_A);
    expect(await realCount(t, sessionId)).toBe(1);
    vi.spyOn(console, "log").mockImplementation(() => {});
    await t.mutation(internal.live.webhooks.expireDroppedConnection, { sessionId, lastEventAt: T0 });
    expect(await sessionOf(t, sessionId)).toMatchObject({ status: "ended", viewerCount: 0 });
    expect(await realCount(t, sessionId)).toBe(0);
  });
});

describe("live.heartbeat", () => {
  test("heartbeat refused without watch access", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t);
    const blocked = await signUp(t, "blocked_one");
    const blocker = await signUp(t, "blocker_one");
    await creator.as.mutation(api.blocks.block, { userId: blocked.userId });
    await blocker.as.mutation(api.blocks.block, { userId: creator.userId });
    // A block either way reads exactly like a missing session.
    expect(await errorCode(beat(blocked.as, sessionId, TAB_A))).toBe("NOT_FOUND");
    expect(await errorCode(beat(blocker.as, sessionId, TAB_A))).toBe("NOT_FOUND");
    const missing = await t.run(async (ctx) => {
      const { _id, _creationTime, ...copy } = (await ctx.db.get("live_stream_sessions", sessionId))!;
      const id = await ctx.db.insert("live_stream_sessions", copy);
      await ctx.db.delete("live_stream_sessions", id);
      return id;
    });
    expect(await errorCode(beat(blocked.as, missing, TAB_A))).toBe("NOT_FOUND");

    const priv = await broadcast(t, { visibility: "private" });
    expect(await errorCode(beat(blocked.as, priv.sessionId, TAB_A))).toBe("NOT_FOUND");
    expect(await errorCode(beat(t, priv.sessionId, TAB_A))).toBe("NOT_FOUND");

    const followers = await broadcast(t, { visibility: "followers" });
    expect(await errorCode(beat(blocked.as, followers.sessionId, TAB_A))).toBe("FORBIDDEN");
    expect(await errorCode(beat(t, followers.sessionId, TAB_A))).toBe("FORBIDDEN");
    await blocked.as.mutation(api.follows.follow, { userId: followers.creator.userId });
    await beat(blocked.as, followers.sessionId, TAB_A);

    const banned = await signUp(t, "banned_one");
    await t.run((ctx) => ctx.db.insert("live_stream_bans", { creatorId: creator.userId, userId: banned.userId, createdAt: Date.now() }));
    expect(await errorCode(beat(banned.as, sessionId, TAB_A))).toBe("BANNED");

    const ended = await broadcast(t, { status: "ended", endedAt: T0 });
    expect(await errorCode(beat(banned.as, ended.sessionId, TAB_A))).toBe("FORBIDDEN");

    // None of the refusals joined anyone.
    expect(await realCount(t, sessionId)).toBe(0);
    expect(await realCount(t, priv.sessionId)).toBe(0);
    expect(await realCount(t, followers.sessionId)).toBe(1);
  });

  test("two tabs of one user count once", async () => {
    const t = setup();
    const { sessionId } = await broadcast(t);
    const viewer = await signUp(t, "viewer_one");
    await beat(viewer.as, sessionId, TAB_A);
    await beat(viewer.as, sessionId, TAB_B);
    await beat(viewer.as, sessionId, TAB_A);
    expect(await realCount(t, sessionId)).toBe(1);
    // Signed out, each tab is its own anonymous viewer.
    await beat(t, sessionId, TAB_A);
    await beat(t, sessionId, TAB_C);
    expect(await realCount(t, sessionId)).toBe(3);
    // Closing one of the user's tabs keeps them watching; closing both doesn't.
    await leave(viewer.as, sessionId, TAB_A);
    expect(await realCount(t, sessionId)).toBe(3);
    await leave(viewer.as, sessionId, TAB_B);
    expect(await realCount(t, sessionId)).toBe(2);
    await leave(t, sessionId, TAB_C);
    expect(await realCount(t, sessionId)).toBe(1);
  });

  test("the same tab may move between broadcasts and sign in", async () => {
    const t = setup();
    const a = await broadcast(t);
    const b = await broadcast(t);
    const viewer = await signUp(t, "viewer_one");
    await beat(t, a.sessionId, TAB_A);
    await beat(t, b.sessionId, TAB_A);
    await beat(viewer.as, a.sessionId, TAB_A);
    expect(await realCount(t, a.sessionId)).toBe(2);
    expect(await realCount(t, b.sessionId)).toBe(1);
  });

  test("the creator isn't counted as a viewer of their own broadcast", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t);
    await beat(creator.as, sessionId, TAB_A);
    expect(await realCount(t, sessionId)).toBe(0);
  });

  test("a malformed tab token is VALIDATION", async () => {
    const t = setup();
    const { sessionId } = await broadcast(t);
    for (const token of ["", "short", "x".repeat(65), "has spaces in it ok", "tab|aaaaaaaaaaaaaaa"]) {
      expect(await errorCode(beat(t, sessionId, token))).toBe("VALIDATION");
      expect(await errorCode(leave(t, sessionId, token))).toBe("VALIDATION");
    }
  });

  test("admins are never counted, even reviewing a private broadcast", async () => {
    const t = setup();
    const admin = await signUp(t, "admin_one", { role: "admin" });
    const pub = await broadcast(t);
    const priv = await broadcast(t, { visibility: "private" });
    expect(await beat(admin.as, pub.sessionId, TAB_A)).toBeNull();
    expect(await beat(admin.as, priv.sessionId, TAB_A)).toBeNull();
    await leave(admin.as, priv.sessionId, TAB_A);
    expect(await roomSize(t, pub.sessionId)).toBe(0);
    expect(await roomSize(t, priv.sessionId)).toBe(0);
  });

  test("leave from a viewer who can't see the broadcast leaves no trace", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t);
    const blocked = await signUp(t, "blocked_one");
    await creator.as.mutation(api.blocks.block, { userId: blocked.userId });
    await leave(blocked.as, sessionId, TAB_A);
    const priv = await broadcast(t, { visibility: "private" });
    await leave(blocked.as, priv.sessionId, TAB_A);
    await leave(t, priv.sessionId, TAB_B);
    const followers = await broadcast(t, { visibility: "followers" });
    await leave(t, followers.sessionId, TAB_B);
    expect(await roomSize(t, sessionId)).toBe(0);
    expect(await roomSize(t, priv.sessionId)).toBe(0);
    expect(await roomSize(t, followers.sessionId)).toBe(0);
  });

  test("leave from a tab that never joined leaves the room as it was", async () => {
    const t = setup();
    const { sessionId } = await broadcast(t);
    const viewer = await signUp(t, "viewer_one");
    await leave(viewer.as, sessionId, TAB_A);
    await leave(t, sessionId, TAB_B);
    expect(await roomSize(t, sessionId)).toBe(0);
    // A second tab of a viewer who is watching: they stay, and no row is added.
    await beat(viewer.as, sessionId, TAB_A);
    await leave(viewer.as, sessionId, TAB_C);
    expect(await realCount(t, sessionId)).toBe(1);
    expect(await roomSize(t, sessionId)).toBe(1);
  });

  test("no query returns viewer identities", async () => {
    const t = setup();
    const { creator, sessionId } = await broadcast(t);
    const viewer = await signUp(t, "viewer_one");
    await beat(viewer.as, sessionId, TAB_A);
    await beat(t, sessionId, TAB_B);
    await snapshot(t);
    expect((await sessionOf(t, sessionId)).viewerCount).toBe(2);
    const results = [
      await creator.as.query(api.live.getForViewer, { sessionId }),
      await t.query(api.live.getForViewer, { sessionId }),
      await creator.as.query(api.live.listLive, { paginationOpts: { numItems: 10, cursor: null } }),
      await creator.as.query(api.live.liveNow, { userId: creator.userId }),
      await creator.as.query(api.live.getBroadcastConfig, {}),
      await creator.as.query(api.chat.listRecent, { sessionId }),
      await creator.as.query(api.reactions.liveTotals, { sessionId }),
    ];
    const text = JSON.stringify(results);
    expect(text).toContain('"viewerCount":2');
    expect(text).not.toContain(viewer.userId);
    expect(text).not.toContain("anon:");
    expect(text).not.toContain(TAB_A);
    expect(text).not.toContain(TAB_B);
    // Heartbeats answer nothing, not even the component's tokens.
    expect(await beat(viewer.as, sessionId, TAB_A)).toBeNull();
    expect(await leave(viewer.as, sessionId, TAB_A)).toBeNull();
  });
});
