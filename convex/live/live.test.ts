// @vitest-environment node
// Channels, stream keys and sessions. The Node-runtime Mux client runs in-process against a
// fake Mux API on a stubbed global fetch, so no test reaches Mux.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, components, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { errorCode, setup, signUp, type Test } from "../test/helpers.testing";
import { INGEST_COOLDOWN_MS } from "./channel";
import { STREAMING_NOT_CONFIGURED } from "./providers/mux/config";
import { isFinal } from "./status";

const KEY = "sk-test-123";
const KEY_PATTERN = /stream_?key/i;

type Call = { method: string; path: string; body: unknown };

/** A fake Mux API: live streams keyed by ID, each with a stream key that never leaves here except by GET or reset. */
function fakeMux() {
  const calls: Call[] = [];
  const keys = new Map<string, string>();
  /** Each stream's playback IDs. New streams are signed-only (C1); `legacyCreate` makes one the old way. */
  const playbackIds = new Map<string, { id: string; policy: string }[]>();
  let next = 0;
  let resets = 0;
  const state = {
    failEnables: 0,
    enabled: new Map<string, boolean>(),
    legacyCreate: false,
    onCreate: null as null | (() => Promise<void>),
    /** Runs while an enable call is in flight (before Mux answers). */
    onEnable: null as null | (() => Promise<void>),
  };
  const streamJson = (id: string) => ({
    id,
    status: "idle",
    stream_key: keys.get(id),
    srt_passphrase: "srt-secret-pass",
    reconnect_window: 60,
    latency_mode: "low",
    passthrough: "p",
    playback_ids: playbackIds.get(id) ?? [],
    new_asset_settings: { playback_policies: (playbackIds.get(id) ?? []).map((entry) => entry.policy) },
    simulcast_targets: [{ id: "st-1", url: "rtmp://example.test/app", stream_key: keys.get(id), status: "idle" }],
  });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const method = init?.method ?? "GET";
    const raw = init?.body;
    calls.push({ method, path: url.pathname, body: typeof raw === "string" && raw !== "" ? JSON.parse(raw) : undefined });
    if (url.hostname !== "api.mux.com") throw new Error(`unexpected host ${url.hostname}`);
    const match = /^\/video\/v1\/live-streams(?:\/([^/]+))?(?:\/([^/]+))?(?:\/([^/]+))?$/.exec(url.pathname);
    if (match === null) return json({ error: { type: "not_found" } }, 404);
    const [, id, verb, playbackId] = match;
    if (id === undefined && method === "POST") {
      const newId = `ls-${++next}`;
      keys.set(newId, KEY);
      state.enabled.set(newId, true);
      playbackIds.set(newId, [
        ...(state.legacyCreate ? [{ id: `${newId}-public`, policy: "public" }] : []),
        { id: `${newId}-signed`, policy: "signed" },
      ]);
      if (state.onCreate !== null) await state.onCreate();
      return json({ data: streamJson(newId) }, 201);
    }
    if (id === undefined || !keys.has(id)) return json({ error: { type: "not_found" } }, 404);
    if (verb === undefined && method === "GET") return json({ data: streamJson(id) });
    if (verb === undefined && method === "DELETE") {
      keys.delete(id);
      return new Response(null, { status: 204 });
    }
    if (verb === "playback-ids" && playbackId !== undefined && method === "DELETE") {
      playbackIds.set(id, (playbackIds.get(id) ?? []).filter((entry) => entry.id !== playbackId));
      return new Response(null, { status: 204 });
    }
    if (verb === "reset-stream-key" && method === "POST") {
      keys.set(id, `sk-test-reset-${++resets}`);
      return json({ data: streamJson(id) }, 201);
    }
    if (verb === "enable" && method === "PUT" && state.failEnables > 0) {
      state.failEnables--;
      return json({ error: { type: "server_error" } }, 500);
    }
    if (verb === "enable" && method === "PUT" && state.onEnable !== null) {
      const hook = state.onEnable;
      state.onEnable = null;
      await hook();
    }
    if ((verb === "disable" || verb === "enable") && method === "PUT") {
      state.enabled.set(id, verb === "enable");
      return new Response(null, { status: 204 });
    }
    return json({ error: { type: "not_found" } }, 404);
  };
  return { fetch, calls, keys, playbackIds, state, paths: () => calls.map((c) => `${c.method} ${c.path}`) };
}

let mux: ReturnType<typeof fakeMux>;

beforeEach(() => {
  mux = fakeMux();
  vi.stubGlobal("fetch", mux.fetch);
  vi.stubEnv("MUX_TOKEN_ID", "test-token-id");
  vi.stubEnv("MUX_TOKEN_SECRET", "test-token-secret");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function creator(t: Test, username = "creator_one") {
  const account = await signUp(t, username);
  const channel = await account.as.action(api.live.ensureChannel, {});
  return { ...account, ...channel };
}

const prepare = { title: "Trading live session", description: "Market analysis", visibility: "public" as const };

/** Every row of every app live table, the `mux` component's mirror, and scheduled functions. */
async function dumpEverything(t: Test): Promise<string> {
  const app = await t.run(async (ctx) => ({
    live_streams: await ctx.db.query("live_streams").collect(),
    live_stream_sessions: await ctx.db.query("live_stream_sessions").collect(),
    live_stream_moderators: await ctx.db.query("live_stream_moderators").collect(),
    live_stream_bans: await ctx.db.query("live_stream_bans").collect(),
    scheduled: await ctx.db.system.query("_scheduled_functions").collect(),
  }));
  const mirror = {
    liveStreams: await t.query(components.mux.catalog.listLiveStreams, { limit: 1000 }),
    events: await t.query(components.mux.catalog.listRecentEvents, { limit: 1000 }),
    assets: await t.query(components.mux.catalog.listAssets, { limit: 1000 }),
    uploads: await t.query(components.mux.catalog.listUploads, { limit: 1000 }),
  };
  return JSON.stringify({ app, mirror });
}

describe("ensureChannel", () => {
  test("creates one Mux stream with signed-only playback and returns the RTMP URL", async () => {
    const t = setup();
    const { as, userId } = await signUp(t, "creator_one");
    const first = await as.action(api.live.ensureChannel, {});
    expect(first.rtmpUrl).toBe("rtmps://global-live.mux.com:443/app");
    const again = await as.action(api.live.ensureChannel, {});
    expect(again.streamId).toBe(first.streamId);
    expect(mux.paths().filter((p) => p === "POST /video/v1/live-streams")).toHaveLength(1);
    expect(mux.calls[0]?.body).toMatchObject({
      playback_policies: ["signed"],
      new_asset_settings: { playback_policies: ["signed"] },
      reconnect_window: 60,
      latency_mode: "low",
    });

    const stream = await t.run((ctx) => ctx.db.get("live_streams", first.streamId));
    expect(stream).toMatchObject({ creatorId: userId, muxLiveStreamId: "ls-1", muxSignedPlaybackId: "ls-1-signed" });
    expect(stream?.muxPlaybackId).toBeUndefined();

    const mirrored = await t.query(components.mux.catalog.getLiveStreamByMuxId, { muxLiveStreamId: "ls-1" });
    expect(mirrored?.playbackIds).toHaveLength(1);
    expect(JSON.stringify(mirrored)).not.toContain(KEY);
  });

  test("without Mux credentials it fails clearly and calls nothing", async () => {
    vi.stubEnv("MUX_TOKEN_SECRET", "");
    const t = setup();
    const { as } = await signUp(t, "creator_one");
    const err = await as.action(api.live.ensureChannel, {}).catch((e: unknown) => e);
    expect((err as { data?: unknown }).data).toEqual({ code: "VALIDATION", message: STREAMING_NOT_CONFIGURED });
    expect(mux.calls).toHaveLength(0);
    const config = await as.query(api.live.getBroadcastConfig, {});
    expect(config).toMatchObject({ streamingConfigured: false, channelExists: false });
  });

  test("a Mux stream made by a failed ensureChannel is deleted", async () => {
    const t = setup();
    const { as, userId } = await signUp(t, "creator_one");
    // The account is suspended while Mux is creating the stream, so saving it fails.
    mux.state.onCreate = () => t.run((ctx) => ctx.db.patch("users", userId, { status: "suspended" }));
    expect(await errorCode(as.action(api.live.ensureChannel, {}))).toBe("ACCOUNT_SUSPENDED");
    expect(mux.paths()).toContain("DELETE /video/v1/live-streams/ls-1");
    expect(await t.run((ctx) => ctx.db.query("live_streams").collect())).toHaveLength(0);
  });

  test("signed out is UNAUTHENTICATED; no username yet is VALIDATION", async () => {
    const t = setup();
    expect(await errorCode(t.action(api.live.ensureChannel, {}))).toBe("UNAUTHENTICATED");
    const { as } = await signUp(t, "no_name_yet", { claim: false });
    expect(await errorCode(as.action(api.live.ensureChannel, {}))).toBe("VALIDATION");
    expect(mux.calls).toHaveLength(0);
  });
});

describe("removePublicPlaybackIds (C1 cleanup, run only with the owner's OK)", () => {
  test("deletes older channels' public playback IDs at Mux and forgets them here", async () => {
    const t = setup();
    mux.state.legacyCreate = true;
    const legacy = await creator(t, "creator_one");
    // A channel saved before the signed-only ruling kept its public ID.
    await t.run((ctx) => ctx.db.patch("live_streams", legacy.streamId, { muxPlaybackId: "ls-1-public" }));
    mux.state.legacyCreate = false;
    const current = await creator(t, "creator_two");

    const result = await t.action(internal.live.providers.mux.client.removePublicPlaybackIds, {});
    expect(result).toEqual({ channels: 2, removed: 1 });
    expect(mux.paths().filter((p) => p.startsWith("DELETE"))).toEqual(["DELETE /video/v1/live-streams/ls-1/playback-ids/ls-1-public"]);
    expect(mux.playbackIds.get("ls-1")).toEqual([{ id: "ls-1-signed", policy: "signed" }]);
    const rows = await t.run((ctx) => ctx.db.query("live_streams").collect());
    expect(rows.map((row) => row.muxPlaybackId)).toEqual([undefined, undefined]);
    expect(rows.map((row) => row.muxSignedPlaybackId)).toEqual(["ls-1-signed", "ls-2-signed"]);
    expect(current.streamId).toBeDefined();

    // Again: nothing left to remove.
    expect(await t.action(internal.live.providers.mux.client.removePublicPlaybackIds, {})).toEqual({ channels: 2, removed: 0 });
    expect(mux.paths().filter((p) => p.startsWith("DELETE"))).toHaveLength(1);
  });

  test("without Mux credentials it fails clearly and calls nothing", async () => {
    const t = setup();
    await creator(t);
    const before = mux.calls.length;
    vi.stubEnv("MUX_TOKEN_ID", "");
    expect(await errorCode(t.action(internal.live.providers.mux.client.removePublicPlaybackIds, {}))).toBe("VALIDATION");
    expect(mux.calls).toHaveLength(before);
  });
});

describe("getBroadcastConfig", () => {
  test("before and after setting up a channel", async () => {
    const t = setup();
    const { as } = await signUp(t, "creator_one");
    expect(await as.query(api.live.getBroadcastConfig, {})).toEqual({
      rtmpUrl: "rtmps://global-live.mux.com:443/app",
      streamingConfigured: true,
      channelExists: false,
      streamId: null,
      ingestPaused: false,
      ingestHeld: false,
      reopensAt: null,
      activeSession: null,
      lastSession: null,
    });
    const { streamId } = await as.action(api.live.ensureChannel, {});
    const config = await as.query(api.live.getBroadcastConfig, {});
    expect(config).toMatchObject({ channelExists: true, streamId, activeSession: null });
    expect(await t.query(api.live.getBroadcastConfig, {})).toBeNull();
  });

  test("broadcast config has no stream key", async () => {
    const t = setup();
    const { as } = await creator(t);
    await as.mutation(api.live.prepareSession, prepare);
    const result = await as.query(api.live.getBroadcastConfig, {});
    expect(result?.activeSession).toMatchObject({ title: prepare.title, status: "waiting" });
    expect(JSON.stringify(result)).not.toMatch(KEY_PATTERN);
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  test(`"${KEY}" appears nowhere in Convex after setup, key reads, a reset and a session`, async () => {
    const t = setup();
    const { as, streamId } = await creator(t);
    const { as: admin } = await signUp(t, "admin_one", { role: "admin" });
    // The owner and an admin read the key (it comes back to them, and only to them).
    expect((await as.action(api.live.getStreamKey, {})).streamKey).toBe(KEY);
    expect((await admin.action(api.live.getStreamKey, { streamId })).streamKey).toBe(KEY);
    const { sessionId } = await as.mutation(api.live.prepareSession, prepare);
    await as.mutation(api.live.updateSession, { sessionId, title: "Renamed" });

    // Every query, as the owner, the admin and a signed-out caller.
    const results = [
      await as.query(api.live.getBroadcastConfig, {}),
      await admin.query(api.live.getBroadcastConfig, {}),
      await t.query(api.live.getBroadcastConfig, {}),
    ];
    for (const result of results) {
      expect(JSON.stringify(result)).not.toContain(KEY);
      expect(JSON.stringify(result)).not.toMatch(KEY_PATTERN);
    }
    const everything = await dumpEverything(t);
    expect(everything).toContain("ls-1"); // the dump really holds the channel and its mirror
    expect(everything).not.toContain(KEY);
    expect(everything).not.toContain("srt-secret-pass");
    expect(everything).not.toMatch(KEY_PATTERN);

    // After a reset, neither the old nor the new key is anywhere either.
    const { streamKey } = await as.action(api.live.resetStreamKey, {});
    expect(streamKey).toBe("sk-test-reset-1");
    const after = await dumpEverything(t);
    expect(after).not.toContain(KEY);
    expect(after).not.toContain(streamKey);
    expect(after).not.toMatch(KEY_PATTERN);
  });
});

describe("stream keys", () => {
  test("the owner reads the key from Mux each time", async () => {
    const t = setup();
    const { as } = await creator(t);
    expect(await as.action(api.live.getStreamKey, {})).toEqual({ streamKey: KEY });
    expect(mux.paths()).toContain("GET /video/v1/live-streams/ls-1");
  });

  test("non-owner cannot read stream key", async () => {
    const t = setup();
    const { streamId } = await creator(t);
    const { as: other } = await signUp(t, "someone_else");
    const { as: moderator } = await signUp(t, "a_moderator", { role: "moderator" });
    const before = mux.calls.length;
    expect(await errorCode(other.action(api.live.getStreamKey, { streamId }))).toBe("FORBIDDEN");
    expect(await errorCode(other.action(api.live.resetStreamKey, { streamId }))).toBe("FORBIDDEN");
    expect(await errorCode(moderator.action(api.live.getStreamKey, { streamId }))).toBe("FORBIDDEN");
    expect(await errorCode(t.action(api.live.getStreamKey, { streamId }))).toBe("UNAUTHENTICATED");
    expect(mux.calls.length).toBe(before);
    // Without a channel of your own there is nothing to read.
    expect(await errorCode(other.action(api.live.getStreamKey, {}))).toBe("NOT_FOUND");
  });

  test("admin can reset any key", async () => {
    const t = setup();
    const { as, streamId } = await creator(t);
    const { as: admin } = await signUp(t, "admin_one", { role: "admin" });
    const { streamKey } = await admin.action(api.live.resetStreamKey, { streamId });
    expect(streamKey).toBe("sk-test-reset-1");
    expect(mux.paths()).toContain("POST /video/v1/live-streams/ls-1/reset-stream-key");
    // The owner now reads the new key.
    expect((await as.action(api.live.getStreamKey, {})).streamKey).toBe("sk-test-reset-1");
  });

  test("key actions fail clearly without Mux credentials", async () => {
    const t = setup();
    const { as } = await creator(t);
    vi.stubEnv("MUX_TOKEN_ID", "");
    const err = await as.action(api.live.getStreamKey, {}).catch((e: unknown) => e);
    expect((err as { data?: unknown }).data).toEqual({ code: "VALIDATION", message: STREAMING_NOT_CONFIGURED });
  });
});

describe("sessions", () => {
  test("prepareSession opens a waiting session", async () => {
    const t = setup();
    const { as, userId, streamId } = await creator(t);
    const { sessionId } = await as.mutation(api.live.prepareSession, { ...prepare, title: "  Trading live session  " });
    const session = await t.run((ctx) => ctx.db.get("live_stream_sessions", sessionId));
    expect(session).toMatchObject({
      streamId,
      creatorId: userId,
      title: "Trading live session",
      description: "Market analysis",
      visibility: "public",
      status: "waiting",
      chatMode: "open",
      slowModeSeconds: 0,
      viewerCount: 0,
      peakViewerCount: 0,
    });
  });

  test("second prepareSession while one is open", async () => {
    const t = setup();
    const { as } = await creator(t);
    await as.mutation(api.live.prepareSession, prepare);
    expect(await errorCode(as.mutation(api.live.prepareSession, prepare))).toBe("SESSION_ACTIVE");
    // A broadcasting session counts as open too.
    const t2 = setup();
    const second = await creator(t2, "creator_two");
    const { sessionId } = await second.as.mutation(api.live.prepareSession, prepare);
    await t2.run((ctx) => ctx.db.patch("live_stream_sessions", sessionId, { status: "reconnecting" }));
    expect(await errorCode(second.as.mutation(api.live.prepareSession, prepare))).toBe("SESSION_ACTIVE");
  });

  test("prepareSession needs a channel, a title and the caller's own ready thumbnail", async () => {
    const t = setup();
    const { as: noChannel } = await signUp(t, "no_channel");
    expect(await errorCode(noChannel.mutation(api.live.prepareSession, prepare))).toBe("NOT_FOUND");
    const { as, userId } = await creator(t);
    expect(await errorCode(as.mutation(api.live.prepareSession, { ...prepare, title: "   " }))).toBe("VALIDATION");
    expect(await errorCode(as.mutation(api.live.prepareSession, { ...prepare, title: "x".repeat(101) }))).toBe("VALIDATION");
    expect(await errorCode(as.mutation(api.live.prepareSession, { ...prepare, description: "x".repeat(1001) }))).toBe("VALIDATION");

    const { userId: otherId } = await signUp(t, "other_person");
    const image = (ownerId: Id<"users">, status: "ready" | "pending") =>
      t.run((ctx) =>
        ctx.db.insert("media_assets", { ownerId, kind: "image", status, r2Key: "images/x", contentType: "image/png", size: 10, createdAt: 0 }),
      );
    const theirs = await image(otherId, "ready");
    const pending = await image(userId, "pending");
    const mine = await image(userId, "ready");
    expect(await errorCode(as.mutation(api.live.prepareSession, { ...prepare, thumbnailAssetId: theirs }))).toBe("FORBIDDEN");
    expect(await errorCode(as.mutation(api.live.prepareSession, { ...prepare, thumbnailAssetId: pending }))).toBe("VALIDATION");
    const { sessionId } = await as.mutation(api.live.prepareSession, { ...prepare, thumbnailAssetId: mine });
    const config = await as.query(api.live.getBroadcastConfig, {});
    expect(config?.activeSession).toMatchObject({ sessionId, thumbnailAssetId: mine });
  });

  test("updateSession edits an open session; only its creator may", async () => {
    const t = setup();
    const { as } = await creator(t);
    const { as: other } = await signUp(t, "someone_else");
    const { sessionId } = await as.mutation(api.live.prepareSession, prepare);
    await as.mutation(api.live.updateSession, { sessionId, title: "New title", description: "", visibility: "followers" });
    const config = await as.query(api.live.getBroadcastConfig, {});
    expect(config?.activeSession).toMatchObject({ title: "New title", description: null, visibility: "followers" });
    expect(await errorCode(other.mutation(api.live.updateSession, { sessionId, title: "Mine now" }))).toBe("FORBIDDEN");
    await as.action(api.live.endSession, { sessionId });
    expect(await errorCode(as.mutation(api.live.updateSession, { sessionId, title: "Too late" }))).toBe("VALIDATION");
  });

  /** A creator whose prepared session is broadcasting (`live`). */
  async function liveSession(t: Test) {
    const c = await creator(t);
    const { sessionId } = await c.as.mutation(api.live.prepareSession, prepare);
    await t.run((ctx) => ctx.db.patch("live_stream_sessions", sessionId, { status: "live", startedAt: 1 }));
    return { ...c, sessionId };
  }

  const count = (path: string) => mux.paths().filter((p) => p === path).length;
  const DISABLE = "PUT /video/v1/live-streams/ls-1/disable";
  const ENABLE = "PUT /video/v1/live-streams/ls-1/enable";
  const streamRow = (t: Test, streamId: Id<"live_streams">) => t.run((ctx) => ctx.db.get("live_streams", streamId));
  /**
   * Under fake timers: move the clock by `ms`, then run every scheduled function now due
   * (not later ones). Callers add a few ms of slack: convex-test's clock ticks during calls.
   */
  async function runDue(t: Test, ms: number) {
    let step = ms;
    await t.finishAllScheduledFunctions(() => {
      vi.advanceTimersByTime(step);
      step = 0;
    });
  }

  test("discarding a waiting session makes no Mux call and leaves ingest enabled", async () => {
    const t = setup();
    const { as, streamId } = await creator(t);
    const { sessionId } = await as.mutation(api.live.prepareSession, prepare);
    const before = mux.calls.length;
    await as.action(api.live.endSession, { sessionId });
    expect(mux.calls.length).toBe(before);
    expect((await t.run((ctx) => ctx.db.get("live_stream_sessions", sessionId)))?.status).toBe("ended");
    expect((await streamRow(t, streamId))?.ingestDisabledAt).toBeUndefined();
    expect(await as.query(api.live.getBroadcastConfig, {})).toMatchObject({ ingestPaused: false, reopensAt: null, activeSession: null });
    expect(mux.state.enabled.get("ls-1")).toBe(true);
  });

  test("ending a broadcast disables ingest and schedules a re-enable that runs after 5 minutes", async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      const { as, streamId, sessionId } = await liveSession(t);
      const before = Date.now();
      await as.action(api.live.endSession, { sessionId });
      expect(count(DISABLE)).toBe(1);
      const ended = await t.run((ctx) => ctx.db.get("live_stream_sessions", sessionId));
      expect(ended).toMatchObject({ status: "ended" });
      const endedAt = (await streamRow(t, streamId))?.ingestDisabledAt ?? 0;
      expect(endedAt).toBeGreaterThanOrEqual(before);
      expect(await as.query(api.live.getBroadcastConfig, {})).toMatchObject({
        ingestPaused: true,
        reopensAt: endedAt + INGEST_COOLDOWN_MS,
        activeSession: null,
      });
      // Ending again is a no-op that never moves it back or disables twice.
      await as.action(api.live.endSession, { sessionId });
      expect(count(DISABLE)).toBe(1);

      await runDue(t, INGEST_COOLDOWN_MS - 1000);
      expect(count(ENABLE)).toBe(0);
      await runDue(t, 2000);
      expect(count(ENABLE)).toBe(1);
      expect(mux.state.enabled.get("ls-1")).toBe(true);
      expect((await streamRow(t, streamId))?.ingestDisabledAt).toBeUndefined();
      expect(await as.query(api.live.getBroadcastConfig, {})).toMatchObject({ ingestPaused: false, reopensAt: null });
    } finally {
      vi.useRealTimers();
    }
  });

  test("prepareSession re-enables at once; the later cool-down re-enable is then a no-op", async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      const { as, streamId, sessionId } = await liveSession(t);
      await as.action(api.live.endSession, { sessionId });
      await as.mutation(api.live.prepareSession, prepare);
      await runDue(t, 10);
      expect(count(ENABLE)).toBe(1);
      expect((await streamRow(t, streamId))?.ingestDisabledAt).toBeUndefined();
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(count(ENABLE)).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  test("prepare-then-discard race leaves ingest enabled and the flag cleared", async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      const { as, streamId, sessionId } = await liveSession(t);
      await as.action(api.live.endSession, { sessionId });
      // Prepare (schedules an immediate re-enable), then discard before it runs.
      const { sessionId: next } = await as.mutation(api.live.prepareSession, prepare);
      await as.action(api.live.endSession, { sessionId: next });
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(count(DISABLE)).toBe(1);
      expect(mux.state.enabled.get("ls-1")).toBe(true);
      expect((await streamRow(t, streamId))?.ingestDisabledAt).toBeUndefined();
      expect(await as.query(api.live.getBroadcastConfig, {})).toMatchObject({ ingestPaused: false, activeSession: null });
      // And a new broadcast can be prepared.
      await as.mutation(api.live.prepareSession, prepare);
    } finally {
      vi.useRealTimers();
    }
  });

  test("a failed re-enable keeps ingestPaused true and retries", async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      const { as, streamId, sessionId } = await liveSession(t);
      await as.action(api.live.endSession, { sessionId });
      mux.state.failEnables = 2;
      await runDue(t, INGEST_COOLDOWN_MS + 10);
      expect(count(ENABLE)).toBe(1);
      expect((await as.query(api.live.getBroadcastConfig, {}))?.ingestPaused).toBe(true);
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(count(ENABLE)).toBe(3);
      expect((await streamRow(t, streamId))?.ingestDisabledAt).toBeUndefined();
      expect((await as.query(api.live.getBroadcastConfig, {}))?.ingestPaused).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  test("re-enabling gives up after a few attempts and stays paused", async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      const { as, sessionId } = await liveSession(t);
      await as.action(api.live.endSession, { sessionId });
      mux.state.failEnables = 100;
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(count(ENABLE)).toBe(4);
      expect((await as.query(api.live.getBroadcastConfig, {}))?.ingestPaused).toBe(true);
      // Preparing a broadcast tries again at once.
      mux.state.failEnables = 0;
      await as.mutation(api.live.prepareSession, prepare);
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect((await as.query(api.live.getBroadcastConfig, {}))?.ingestPaused).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  test("a newer pause that lands while a re-enable is in flight wins: Mux ends disabled", async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      const { as, streamId, sessionId } = await liveSession(t);
      await as.action(api.live.endSession, { sessionId });
      const first = (await streamRow(t, streamId))?.ingestDisabledAt;
      const newer = (first ?? 0) + 60_000;
      // While the first re-enable's Mux call is in flight, a second end pauses the channel again.
      mux.state.onEnable = () => t.run((ctx) => ctx.db.patch("live_streams", streamId, { ingestDisabledAt: newer }));
      await runDue(t, INGEST_COOLDOWN_MS + 10);
      expect(count(ENABLE)).toBe(1);
      expect(count(DISABLE)).toBe(2);
      expect(mux.state.enabled.get("ls-1")).toBe(false);
      expect((await streamRow(t, streamId))?.ingestDisabledAt).toBe(newer);
      expect((await as.query(api.live.getBroadcastConfig, {}))?.ingestPaused).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  test("the pause flag is written before Mux disable, so a failed disable still recovers", async () => {
    vi.useFakeTimers();
    try {
      const t = setup();
      const { as, streamId, sessionId } = await liveSession(t);
      mux.keys.delete("ls-1"); // disable now 404s
      expect(await as.action(api.live.endSession, { sessionId }).then(() => "ok", () => "failed")).toBe("failed");
      expect((await streamRow(t, streamId))?.ingestDisabledAt).toBeGreaterThan(0);
      expect((await t.run((ctx) => ctx.db.get("live_stream_sessions", sessionId)))?.status).toBe("live");
      mux.keys.set("ls-1", KEY);
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect((await streamRow(t, streamId))?.ingestDisabledAt).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  test("non-owner cannot end a session; an admin can", async () => {
    const t = setup();
    const { as } = await creator(t);
    const { as: other } = await signUp(t, "someone_else");
    const { as: admin } = await signUp(t, "admin_one", { role: "admin" });
    const { sessionId } = await as.mutation(api.live.prepareSession, prepare);
    expect(await errorCode(other.action(api.live.endSession, { sessionId }))).toBe("FORBIDDEN");
    await admin.action(api.live.endSession, { sessionId });
    expect((await t.run((ctx) => ctx.db.get("live_stream_sessions", sessionId)))?.status).toBe("ended");
  });

  test("a waiting session can be ended even after the credentials are gone", async () => {
    const t = setup();
    const { as } = await creator(t);
    const { sessionId } = await as.mutation(api.live.prepareSession, prepare);
    vi.stubEnv("MUX_TOKEN_ID", "");
    await as.action(api.live.endSession, { sessionId });
    expect((await t.run((ctx) => ctx.db.get("live_stream_sessions", sessionId)))?.status).toBe("ended");
  });

  test("isFinal", () => {
    expect(isFinal("ended")).toBe(true);
    expect(isFinal("failed")).toBe(true);
    for (const status of ["waiting", "connecting", "live", "reconnecting"] as const) expect(isFinal(status)).toBe(false);
  });
});
