// POST /webhooks/mux end to end: signature check, the `webhook_events` log (deduped by
// event ID, stream keys stripped), and the scheduled processor that moves sessions,
// keeps the `mux` mirror current and writes the live announcement. Bodies are
// signed with a test secret by the same scheme verifyMuxSignature checks. Scheduled work
// (the processor, then feed fan-out on the workpool) runs with fake timers (`drain`).
//
// Review Focus 1 (duplicate and out-of-order webhooks) and 4 (encoder reconnect) are
// pinned here.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, components, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { errorCode, setup, signUp, type Test, type TestAs } from "../test/helpers.testing";
import { liveHooks } from "./hooks";

const SECRET = "whsec-test-secret";
const KEY = "sk-test-123";
const MUX_STREAM = "mux-ls-1";
const ASSET = "mux-asset-1";
const T0 = Date.parse("2026-11-26T12:00:00.000Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  vi.stubEnv("MUX_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("CONVEX_SITE_URL", "https://test-deployment.convex.site");
  vi.stubEnv("IMAGE_URL_SECRET", "test-image-url-secret");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const encoder = new TextEncoder();

function hex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** `t=<seconds>,v1=<HMAC-SHA256 of "<t>.<body>">`, as Mux signs. */
async function sign(body: string, secret = SECRET): Promise<string> {
  const t = Math.floor(Date.now() / 1000);
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(`${t}.${body}`));
  return `t=${t},v1=${hex(signature)}`;
}

let seq = 0;

type MuxEvent = { id: string; type: string; created_at: string; data: Record<string, unknown>; [key: string]: unknown };

/** A Mux live-stream event as Mux sends it: the whole live stream in `data`, stream key included. */
function liveEvent(kind: string, at: number, opts: { id?: string; stream?: string; assetId?: string } = {}): MuxEvent {
  const stream = opts.stream ?? MUX_STREAM;
  return {
    id: opts.id ?? `evt-${++seq}`,
    type: `video.live_stream.${kind}`,
    created_at: new Date(at).toISOString(),
    object: { type: "live", id: stream },
    environment: { id: "env-1", name: "Development" },
    attempts: [],
    data: {
      id: stream,
      status: kind === "active" ? "active" : "idle",
      stream_key: KEY,
      srt_passphrase: "srt-secret-pass",
      latency_mode: "low",
      reconnect_window: 60,
      max_continuous_duration: 43200,
      created_at: 1795670000,
      ...(opts.assetId === undefined ? {} : { active_asset_id: opts.assetId }),
      playback_ids: [
        { id: `${stream}-public`, policy: "public" },
        { id: `${stream}-signed`, policy: "signed" },
      ],
      simulcast_targets: [{ id: "st-1", url: "rtmp://example.test/app", stream_key: KEY, status: "idle" }],
      new_asset_settings: { playback_policies: ["public", "signed"] },
    },
  };
}

/**
 * A Mux asset event for the live stream's recording. `is_live` is true while the stream is
 * still active (Mux sends `ready` mid-broadcast) and false once it completed.
 */
function assetEvent(
  kind: string,
  at: number,
  opts: { id?: string; assetId?: string; stream?: string; isLive?: boolean; createdAt?: number } = {},
): MuxEvent {
  const assetId = opts.assetId ?? ASSET;
  return {
    id: opts.id ?? `evt-${++seq}`,
    type: `video.asset.${kind}`,
    created_at: new Date(at).toISOString(),
    object: { type: "asset", id: assetId },
    environment: { id: "env-1", name: "Development" },
    attempts: [],
    data: {
      id: assetId,
      status: kind === "errored" ? "errored" : kind === "ready" || kind === "live_stream_completed" ? "ready" : "preparing",
      is_live: opts.isLive ?? kind !== "live_stream_completed",
      created_at: Math.floor((opts.createdAt ?? at) / 1000),
      live_stream_id: opts.stream ?? MUX_STREAM,
      ingest_type: "live_rtmp",
      duration: 120.5,
      playback_ids: [
        { id: `${assetId}-public`, policy: "public" },
        { id: `${assetId}-signed`, policy: "signed" },
      ],
    },
  };
}

async function post(t: Test, body: string, signature: string | null): Promise<Response> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (signature !== null) headers["mux-signature"] = signature;
  return await t.fetch("/webhooks/mux", { method: "POST", headers, body });
}

/** Delivers one signed event and runs everything it schedules. */
async function deliver(t: Test, event: MuxEvent): Promise<Response> {
  const body = JSON.stringify(event);
  const response = await post(t, body, await sign(body));
  await drain(t);
  return response;
}

async function deliverAll(t: Test, events: MuxEvent[]): Promise<void> {
  for (const event of events) expect((await deliver(t, event)).status).toBe(200);
}

async function drain(t: Test): Promise<void> {
  await t.finishAllScheduledFunctions(vi.runAllTimers, 1000);
}

/** A creator with a channel on MUX_STREAM (inserted directly: no Mux API is involved here). */
async function creator(t: Test, username = "creator_one") {
  const account = await signUp(t, username);
  const streamId = await t.run((ctx) =>
    ctx.db.insert("live_streams", {
      creatorId: account.userId,
      muxLiveStreamId: MUX_STREAM,
      muxPlaybackId: `${MUX_STREAM}-public`,
      muxSignedPlaybackId: `${MUX_STREAM}-signed`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
  );
  return { ...account, streamId };
}

const prepareArgs = (visibility: "public" | "followers" | "private" = "public") => ({
  title: "Trading live session",
  description: "Market analysis",
  visibility,
});

async function prepared(t: Test, visibility: "public" | "followers" | "private" = "public") {
  const c = await creator(t);
  const { sessionId } = await c.as.mutation(api.live.prepareSession, prepareArgs(visibility));
  return { ...c, sessionId };
}

async function sessions(t: Test): Promise<Doc<"live_stream_sessions">[]> {
  return await t.run((ctx) => ctx.db.query("live_stream_sessions").collect());
}

async function onlySession(t: Test): Promise<Doc<"live_stream_sessions">> {
  const all = await sessions(t);
  expect(all).toHaveLength(1);
  return all[0]!;
}

async function livePosts(t: Test, sessionId: Id<"live_stream_sessions">) {
  return await t.run((ctx) =>
    ctx.db
      .query("posts")
      .withIndex("by_live_session", (q) => q.eq("liveSessionId", sessionId))
      .collect(),
  );
}

async function webhookRows(t: Test): Promise<Doc<"webhook_events">[]> {
  return await t.run((ctx) => ctx.db.query("webhook_events").collect());
}

async function feedPostIds(as: TestAs): Promise<string[]> {
  const result = await as.query(api.feed.following, { paginationOpts: { numItems: 50, cursor: null } });
  return result.page.map((view: { postId: string }) => view.postId);
}

/** Every app table this pipeline writes, scheduled functions, and the `mux` component's tables. */
async function dumpEverything(t: Test): Promise<string> {
  const app = await t.run(async (ctx) => ({
    webhook_events: await ctx.db.query("webhook_events").collect(),
    live_streams: await ctx.db.query("live_streams").collect(),
    live_stream_sessions: await ctx.db.query("live_stream_sessions").collect(),
    posts: await ctx.db.query("posts").collect(),
    feed_items: await ctx.db.query("feed_items").collect(),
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

describe("POST /webhooks/mux", () => {
  test("bad signature returns 401 and stores nothing", async () => {
    const t = setup();
    await creator(t);
    const body = JSON.stringify(liveEvent("connected", T0));
    expect((await post(t, body, await sign(body, "wrong-secret"))).status).toBe(401);
    expect((await post(t, body, null)).status).toBe(401);
    const tampered = JSON.stringify({ ...JSON.parse(body), type: "video.live_stream.active" });
    expect((await post(t, tampered, await sign(body))).status).toBe(401);
    await drain(t);
    expect(await webhookRows(t)).toHaveLength(0);
    expect(await sessions(t)).toHaveLength(0);
    expect(await t.query(components.mux.catalog.listLiveStreams, { limit: 10 })).toHaveLength(0);
  });

  test("no secret configured fails closed with 401", async () => {
    const t = setup();
    vi.stubEnv("MUX_WEBHOOK_SECRET", "");
    const body = JSON.stringify(liveEvent("connected", T0));
    expect((await post(t, body, await sign(body))).status).toBe(401);
    expect(await webhookRows(t)).toHaveLength(0);
  });

  test("a signed body that isn't a Mux event is a 400 and stores nothing", async () => {
    const t = setup();
    const body = JSON.stringify({ hello: "world" });
    expect((await post(t, body, await sign(body))).status).toBe(400);
    expect(await webhookRows(t)).toHaveLength(0);
  });

  test("unknown stream returns 200 and is logged", async () => {
    const t = setup();
    await creator(t);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const event = liveEvent("connected", T0, { stream: "someone-elses-stream" });
    expect((await deliver(t, event)).status).toBe(200);
    const rows = await webhookRows(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ provider: "mux", eventId: event.id, type: "video.live_stream.connected" });
    expect(rows[0]!.processedAt).toBeTypeOf("number");
    expect(rows[0]!.outcome).toBe("unknown_stream");
    expect(await sessions(t)).toHaveLength(0);
    expect(await t.query(components.mux.catalog.listLiveStreams, { limit: 10 })).toHaveLength(0);
    // Logged by ID only: no payload, no key.
    const logged = log.mock.calls.map((call) => call.join(" ")).join("\n");
    expect(logged).toContain(event.id);
    expect(logged).not.toContain(KEY);
    expect(logged).not.toContain("someone-elses-stream-public");
  });

  test("unknown event types are stored, answered 200 and logged", async () => {
    const t = setup();
    vi.spyOn(console, "log").mockImplementation(() => {});
    // video.upload.* is handled since Task 16; delivery notices are not.
    const event = { ...liveEvent("connected", T0), type: "video.delivery.high_traffic" };
    expect((await deliver(t, event)).status).toBe(200);
    const rows = await webhookRows(t);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.outcome).toBe("unhandled_type");
    expect(rows[0]!.processedAt).toBeTypeOf("number");
  });

  test("stored payload has no stream key", async () => {
    const t = setup();
    await prepared(t);
    await deliverAll(t, [
      liveEvent("created", T0 - 60_000),
      liveEvent("connected", T0 + 1_000),
      liveEvent("recording", T0 + 2_000),
      liveEvent("active", T0 + 3_000, { assetId: ASSET }),
      assetEvent("created", T0 + 3_500),
      liveEvent("disconnected", T0 + 4_000),
      liveEvent("idle", T0 + 70_000),
      assetEvent("live_stream_completed", T0 + 71_000),
    ]);
    // The pipeline really ran: the stream and asset are mirrored, the events stored.
    expect((await webhookRows(t)).length).toBe(8);
    expect(await t.query(components.mux.catalog.listLiveStreams, { limit: 10 })).toHaveLength(1);
    expect(await t.query(components.mux.catalog.listAssets, { limit: 10 })).toHaveLength(1);
    const dump = await dumpEverything(t);
    expect(dump).not.toContain(KEY);
    expect(dump).not.toContain("srt-secret-pass");
    expect(dump).not.toMatch(/stream_?key/i);
    // The processor's scheduled args are the row ID only.
    const scheduled = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    for (const job of scheduled.filter((s) => s.name.includes("webhooks"))) {
      expect(Object.keys(job.args[0] as object)).toEqual(["eventId"]);
    }
    // And the mux component's own event log is not used: webhook_events is the log.
    expect(await t.query(components.mux.catalog.listRecentEvents, { limit: 10 })).toHaveLength(0);
  });

  test("dedupes by event id", async () => {
    const t = setup();
    const { sessionId } = await prepared(t);
    const active = liveEvent("active", T0 + 2_000, { assetId: ASSET });
    await deliverAll(t, [liveEvent("connected", T0 + 1_000), active]);
    // Mux retries the same event: the same body, signed again.
    expect((await deliver(t, active)).status).toBe(200);
    expect((await deliver(t, active)).status).toBe(200);
    expect((await webhookRows(t)).filter((row) => row.eventId === active.id)).toHaveLength(1);
    const posts = await livePosts(t, sessionId);
    expect(posts.filter((p) => p.type === "live_announcement")).toHaveLength(1);
  });
});

describe("session lifecycle", () => {
  test("connected moves a waiting session to connecting; active makes it live with an announcement", async () => {
    const t = setup();
    const { sessionId, userId } = await prepared(t);
    await deliver(t, liveEvent("connected", T0 + 1_000));
    expect((await onlySession(t)).status).toBe("connecting");
    expect(await livePosts(t, sessionId)).toHaveLength(0);

    await deliver(t, liveEvent("active", T0 + 2_000, { assetId: ASSET }));
    const session = await onlySession(t);
    expect(session).toMatchObject({ _id: sessionId, status: "live", startedAt: T0 + 2_000, lastEventAt: T0 + 2_000, muxAssetId: ASSET, replayStatus: "processing" });
    const [announcement, ...rest] = await livePosts(t, sessionId);
    expect(rest).toHaveLength(0);
    expect(announcement).toMatchObject({ type: "live_announcement", authorId: userId, visibility: "public", status: "published", text: "Trading live session" });
  });

  test("a connected with no open session creates one titled '<displayName> is live'", async () => {
    const t = setup();
    const { userId, streamId } = await creator(t);
    await deliver(t, liveEvent("connected", T0 + 1_000));
    const session = await onlySession(t);
    expect(session).toMatchObject({ creatorId: userId, streamId, title: "creator_one is live", visibility: "public", status: "connecting", chatMode: "open" });
  });

  test("encoder-started broadcasts use the configured category and audience", async () => {
    const t = setup();
    const admin = await signUp(t, "broadcast_admin", { role: "admin" });
    const categoryId = await admin.as.mutation(api.categories.create, { name: "Studio", slug: "studio" });
    await admin.as.mutation(api.configuration.setLiveDefaults, { categoryId, visibility: "private" });
    const { userId } = await creator(t);

    await deliver(t, liveEvent("connected", T0 + 1_000));
    await deliver(t, liveEvent("active", T0 + 2_000, { assetId: ASSET }));

    const session = await onlySession(t);
    expect(session).toMatchObject({ creatorId: userId, categoryId, visibility: "private", status: "live", listed: false });
    expect(await t.query(api.live.getForViewer, { sessionId: session._id })).toBeNull();
  });

  test("auto-created session is OCC-safe against prepareSession", async () => {
    // The webhook first: prepareSession then finds the open session.
    const t = setup();
    const { as } = await creator(t);
    await deliver(t, liveEvent("connected", T0 + 1_000));
    expect(await errorCode(as.mutation(api.live.prepareSession, prepareArgs()))).toBe("SESSION_ACTIVE");
    expect(await sessions(t)).toHaveLength(1);

    // prepareSession first: the webhook moves the prepared session instead of opening another.
    const t2 = setup();
    const c2 = await creator(t2);
    const { sessionId } = await c2.as.mutation(api.live.prepareSession, prepareArgs());
    await deliver(t2, liveEvent("connected", T0 + 1_000));
    const only = await onlySession(t2);
    expect(only).toMatchObject({ _id: sessionId, status: "connecting", title: "Trading live session" });
  });

  test("idle sets endedAt", async () => {
    const t = setup();
    const { as } = await prepared(t);
    await deliverAll(t, [
      liveEvent("connected", T0 + 1_000),
      liveEvent("active", T0 + 2_000, { assetId: ASSET }),
      liveEvent("disconnected", T0 + 10_000),
      liveEvent("idle", T0 + 70_000),
    ]);
    expect(await onlySession(t)).toMatchObject({ status: "ended", endedAt: T0 + 70_000, startedAt: T0 + 2_000 });
    // The Go Live page now shows it as the last broadcast.
    const config = await as.query(api.live.getBroadcastConfig, {});
    expect(config).toMatchObject({ activeSession: null, lastSession: { status: "ended", endedAt: T0 + 70_000, replayStatus: "processing" } });
    // The channel's ingest is left alone when a broadcast stops on its own.
    expect((await t.run((ctx) => ctx.db.query("live_streams").first()))?.ingestDisabledAt).toBeUndefined();
  });

  test("an idle for a session still waiting moves nothing", async () => {
    const t = setup();
    const { as, sessionId } = await prepared(t);
    await deliver(t, liveEvent("idle", T0 + 1_000));
    expect((await onlySession(t)).status).toBe("waiting");
    // Discarded without going live: not a "last broadcast".
    expect(await as.mutation(internal.live.channel.markEnded, { sessionId, onlyIfWaiting: true })).toBe("ended");
    expect(await as.query(api.live.getBroadcastConfig, {})).toMatchObject({ activeSession: null, lastSession: null });
  });

  test("reconnect within window keeps session", async () => {
    const t = setup();
    const { sessionId } = await prepared(t);
    await deliverAll(t, [
      liveEvent("connected", T0 + 1_000),
      liveEvent("active", T0 + 2_000, { assetId: ASSET }),
      liveEvent("disconnected", T0 + 30_000),
    ]);
    expect((await onlySession(t)).status).toBe("reconnecting");
    await deliver(t, liveEvent("active", T0 + 50_000, { assetId: ASSET }));
    const session = await onlySession(t);
    expect(session).toMatchObject({ _id: sessionId, status: "live", startedAt: T0 + 2_000, muxAssetId: ASSET });
    expect((await livePosts(t, sessionId)).filter((p) => p.type === "live_announcement")).toHaveLength(1);
  });

  test("reconnecting stays on connected", async () => {
    const t = setup();
    await prepared(t);
    await deliverAll(t, [
      liveEvent("connected", T0 + 1_000),
      liveEvent("active", T0 + 2_000, { assetId: ASSET }),
      liveEvent("disconnected", T0 + 30_000),
      liveEvent("connected", T0 + 45_000),
    ]);
    expect((await onlySession(t)).status).toBe("reconnecting");
    await deliver(t, liveEvent("active", T0 + 46_000, { assetId: ASSET }));
    expect(await onlySession(t)).toMatchObject({ status: "live", startedAt: T0 + 2_000, lastEventAt: T0 + 46_000 });
  });

  test("older event is ignored", async () => {
    const t = setup();
    await prepared(t);
    const disconnected = liveEvent("disconnected", T0 + 30_000);
    const activeAgain = liveEvent("active", T0 + 50_000, { assetId: ASSET });
    // Delivered out of order: the reconnect's `active` lands before the drop it followed.
    await deliverAll(t, [liveEvent("connected", T0 + 1_000), liveEvent("active", T0 + 2_000, { assetId: ASSET }), activeAgain, disconnected]);
    const session = await onlySession(t);
    expect(session).toMatchObject({ status: "live", lastEventAt: T0 + 50_000 });
    const row = (await webhookRows(t)).find((r) => r.eventId === disconnected.id);
    expect(row).toMatchObject({ outcome: "stale" });
    expect(row?.processedAt).toBeTypeOf("number");
  });

  test("ignores active after ended", async () => {
    const t = setup();
    const { sessionId } = await prepared(t);
    await deliverAll(t, [
      liveEvent("connected", T0 + 1_000),
      liveEvent("active", T0 + 2_000, { assetId: ASSET }),
      liveEvent("idle", T0 + 70_000),
    ]);
    // A late `active` from before the end (another event ID) must not reopen it or start another.
    await deliver(t, liveEvent("active", T0 + 40_000, { assetId: ASSET }));
    await deliver(t, liveEvent("connected", T0 + 39_000));
    const session = await onlySession(t);
    expect(session).toMatchObject({ _id: sessionId, status: "ended", endedAt: T0 + 70_000 });
    expect((await livePosts(t, sessionId)).filter((p) => p.type === "live_announcement")).toHaveLength(1);
  });

  test("app-ended session is not reopened by later events", async () => {
    const t = setup();
    const { as, sessionId, streamId } = await prepared(t);
    await deliverAll(t, [liveEvent("connected", T0 + 1_000), liveEvent("active", T0 + 2_000, { assetId: ASSET })]);
    // live.endSession without the Mux call: the pause is recorded, then the session ends.
    await t.run((ctx) => ctx.db.patch("live_streams", streamId, { ingestDisabledAt: Date.now() }));
    expect(await as.mutation(internal.live.channel.markEnded, { sessionId, onlyIfWaiting: false })).toBe("ended");
    const ended = await onlySession(t);
    // Draining the feed workpool moves the fake clock on; later events follow the real end.
    const end = ended.endedAt!;

    // Mux reports the cut, then OBS retries before Mux refuses it.
    await deliverAll(t, [
      liveEvent("disconnected", end + 1_000),
      liveEvent("connected", end + 5_000),
      liveEvent("active", end + 6_000, { assetId: ASSET }),
      liveEvent("idle", end + 70_000),
    ]);
    const after = await onlySession(t);
    expect(after).toMatchObject({ _id: sessionId, status: "ended", endedAt: end });
    expect((await livePosts(t, sessionId)).filter((p) => p.type === "live_announcement")).toHaveLength(1);

    // Once ingest has reopened, a new connect is a new broadcast.
    await t.run((ctx) => ctx.db.patch("live_streams", streamId, { ingestDisabledAt: undefined }));
    await deliver(t, liveEvent("connected", end + 400_000));
    const all = await sessions(t);
    expect(all).toHaveLength(2);
    expect(all.find((s) => s._id !== sessionId)).toMatchObject({ status: "connecting", title: "creator_one is live" });
  });

  test("onLiveStarted runs once per session, on the first move to live", async () => {
    const t = setup();
    const spy = vi.spyOn(liveHooks, "onLiveStarted");
    const { sessionId } = await prepared(t);
    await deliverAll(t, [
      liveEvent("connected", T0 + 1_000),
      liveEvent("active", T0 + 2_000, { assetId: ASSET }),
      liveEvent("disconnected", T0 + 30_000),
      liveEvent("connected", T0 + 40_000),
      liveEvent("active", T0 + 41_000, { assetId: ASSET }),
    ]);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![1]).toBe(sessionId);
  });

  test("other live-stream events only update the mirror", async () => {
    const t = setup();
    await prepared(t);
    await deliverAll(t, [liveEvent("enabled", T0 + 1_000), liveEvent("recording", T0 + 2_000)]);
    expect((await onlySession(t)).status).toBe("waiting");
    const mirrored = await t.query(components.mux.catalog.listLiveStreams, { limit: 10 });
    expect(mirrored).toHaveLength(1);
    expect(mirrored[0]).toMatchObject({ muxLiveStreamId: MUX_STREAM });
  });
});

describe("announcement audience", () => {
  test("announcement for a followers-only session reaches followers only", async () => {
    const t = setup();
    const { sessionId, userId } = await prepared(t, "followers");
    const fan = await signUp(t, "fan_one");
    const stranger = await signUp(t, "stranger_one");
    await fan.as.mutation(api.follows.follow, { userId });
    await drain(t);
    await deliverAll(t, [liveEvent("connected", T0 + 1_000), liveEvent("active", T0 + 2_000, { assetId: ASSET })]);
    const [announcement] = await livePosts(t, sessionId);
    expect(announcement).toMatchObject({ type: "live_announcement", visibility: "followers" });
    expect(await feedPostIds(fan.as)).toContain(announcement!._id);
    expect(await feedPostIds(stranger.as)).not.toContain(announcement!._id);
    expect(await stranger.as.query(api.posts.get, { postId: announcement!._id })).toBeNull();
    expect(await t.query(api.posts.get, { postId: announcement!._id })).toBeNull();
    const seen = await fan.as.query(api.posts.get, { postId: announcement!._id });
    expect(seen?.live).toMatchObject({ sessionId, status: "live", title: "Trading live session", replayStatus: "processing" });
  });

  test("a private session's announcement reaches only the creator", async () => {
    const t = setup();
    const { sessionId, userId, as } = await prepared(t, "private");
    const fan = await signUp(t, "fan_one");
    await fan.as.mutation(api.follows.follow, { userId });
    await drain(t);
    await deliverAll(t, [liveEvent("connected", T0 + 1_000), liveEvent("active", T0 + 2_000, { assetId: ASSET })]);
    const [announcement] = await livePosts(t, sessionId);
    expect(await feedPostIds(as)).toContain(announcement!._id);
    expect(await feedPostIds(fan.as)).not.toContain(announcement!._id);
  });
});

describe("replay", () => {
  test("a recording completed after idle stays on the original announcement and the Replays tab", async () => {
    const t = setup();
    const { sessionId, userId, as } = await prepared(t);
    await deliverAll(t, [
      liveEvent("connected", T0 + 1_000),
      liveEvent("active", T0 + 2_000, { assetId: ASSET }),
      assetEvent("created", T0 + 2_500),
      // The live asset is playable while it records: not a replay yet.
      assetEvent("ready", T0 + 5_000),
    ]);
    const originalPosts = await livePosts(t, sessionId);
    expect(originalPosts).toMatchObject([{ type: "live_announcement", authorId: userId }]);
    await deliver(t, liveEvent("idle", T0 + 70_000));
    expect(await livePosts(t, sessionId)).toEqual(originalPosts);
    expect((await onlySession(t)).replayStatus).toBe("processing");

    await deliver(t, assetEvent("live_stream_completed", T0 + 71_000));
    const session = await onlySession(t);
    expect(session).toMatchObject({
      replayStatus: "ready",
      muxAssetId: ASSET,
      replaySignedPlaybackId: `${ASSET}-signed`,
      // I1: the replay's length, for how long its playback tokens last.
      replayDurationSeconds: 120.5,
    });
    // C1: signed-only. A public replay ID (an older channel's asset may have one) is never kept.
    expect(session.replayPublicPlaybackId).toBeUndefined();
    const pageArgs = { userId, paginationOpts: { numItems: 10, cursor: null } };
    const timeline = await as.query(api.posts.listByAuthor, pageArgs);
    expect(timeline.page).toMatchObject([{
      postId: originalPosts[0]!._id,
      type: "live_announcement",
      live: { sessionId, status: "ended", replayStatus: "ready" },
    }]);
    expect((await as.query(api.live.listReplays, pageArgs)).page).toMatchObject([{ sessionId }]);
    expect(await as.query(api.posts.count, { userId })).toBe(1);

    // More asset events leave the timeline untouched.
    await deliverAll(t, [assetEvent("ready", T0 + 80_000), assetEvent("live_stream_completed", T0 + 81_000), assetEvent("updated", T0 + 82_000)]);
    expect(await livePosts(t, sessionId)).toEqual(originalPosts);
    expect(await t.query(components.mux.catalog.listAssets, { limit: 10 })).toHaveLength(1);
  });

  test.each(["idle", "app End"])("a completed recording adds no post when the session ends via %s", async (end) => {
    const t = setup();
    const { as, sessionId } = await prepared(t);
    await deliverAll(t, [
      liveEvent("connected", T0 + 1_000),
      liveEvent("active", T0 + 2_000, { assetId: ASSET }),
      assetEvent("live_stream_completed", T0 + 71_000),
    ]);
    const originalPosts = await livePosts(t, sessionId);
    expect(originalPosts).toMatchObject([{ type: "live_announcement" }]);
    if (end === "idle") await deliver(t, liveEvent("idle", T0 + 70_000));
    else expect(await as.mutation(internal.live.channel.markEnded, { sessionId, onlyIfWaiting: false })).toBe("ended");
    expect(await onlySession(t)).toMatchObject({ status: "ended", replayStatus: "ready" });
    expect(await livePosts(t, sessionId)).toEqual(originalPosts);
  });

  test("asset.ready makes the recording available through the announcement", async () => {
    const t = setup();
    const { sessionId, as } = await prepared(t);
    await deliverAll(t, [
      liveEvent("connected", T0 + 1_000),
      liveEvent("active", T0 + 2_000, { assetId: ASSET }),
      liveEvent("idle", T0 + 70_000),
      // Finalised: the stream is no longer live.
      assetEvent("ready", T0 + 72_000, { isLive: false, createdAt: T0 + 2_000 }),
    ]);
    const posts = await livePosts(t, sessionId);
    expect(posts).toMatchObject([{ type: "live_announcement" }]);
    const view = await as.query(api.posts.get, { postId: posts[0]!._id });
    expect(view).toMatchObject({ type: "live_announcement", live: { sessionId, status: "ended", replayStatus: "ready" } });
    // Playback IDs stay behind the watch page's access checks.
    expect(JSON.stringify(view)).not.toContain(`${ASSET}-signed`);
  });

  test("asset errored marks replay failed", async () => {
    const t = setup();
    const { sessionId } = await prepared(t);
    await deliverAll(t, [
      liveEvent("connected", T0 + 1_000),
      liveEvent("active", T0 + 2_000, { assetId: ASSET }),
      liveEvent("idle", T0 + 70_000),
      assetEvent("errored", T0 + 71_000),
      // A late success never undoes the failure.
      assetEvent("live_stream_completed", T0 + 72_000),
    ]);
    expect((await onlySession(t)).replayStatus).toBe("failed");
    expect((await livePosts(t, sessionId)).filter((p) => p.type === "replay")).toHaveLength(0);
  });

  test("an asset for an unknown stream is logged and not mirrored", async () => {
    const t = setup();
    await prepared(t);
    vi.spyOn(console, "log").mockImplementation(() => {});
    await deliver(t, assetEvent("ready", T0 + 1_000, { assetId: "other-asset", stream: "other-stream" }));
    expect((await webhookRows(t))[0]).toMatchObject({ outcome: "unknown_asset" });
    expect(await t.query(components.mux.catalog.listAssets, { limit: 10 })).toHaveLength(0);
  });
});

/** Delivers one event and runs what is due now, but not jobs scheduled seconds ahead. */
async function deliverNow(t: Test, event: MuxEvent): Promise<void> {
  const body = JSON.stringify(event);
  expect((await post(t, body, await sign(body))).status).toBe(200);
  for (let i = 0; i < 5; i++) {
    await vi.advanceTimersByTimeAsync(10);
    await t.finishInProgressScheduledFunctions();
  }
}

describe("fix round 1", () => {
  /** Broadcast A: live from T0 + 2 s, idle at T0 + 70 s. */
  async function endedBroadcastA(t: Test) {
    const c = await prepared(t);
    await deliverAll(t, [
      liveEvent("connected", T0 + 1_000),
      liveEvent("active", T0 + 2_000, { assetId: ASSET }),
      liveEvent("idle", T0 + 70_000),
    ]);
    return c;
  }

  test("a late active from the last broadcast doesn't start a newly prepared one (I1)", async () => {
    const t = setup();
    const spy = vi.spyOn(liveHooks, "onLiveStarted");
    const { as } = await endedBroadcastA(t);
    expect(spy).toHaveBeenCalledTimes(1);
    const { sessionId: b } = await as.mutation(api.live.prepareSession, { ...prepareArgs(), title: "Second broadcast" });
    // Mux redelivers A's `active` (another event ID, A's time).
    await deliver(t, liveEvent("active", T0 + 2_000, { assetId: ASSET }));
    const session = await t.run((ctx) => ctx.db.get("live_stream_sessions", b));
    expect(session).toMatchObject({ status: "waiting" });
    expect(session?.startedAt).toBeUndefined();
    expect(session?.muxAssetId).toBeUndefined();
    expect(session?.lastEventAt).toBeUndefined();
    expect(await livePosts(t, b)).toHaveLength(0);
    expect(spy).toHaveBeenCalledTimes(1);
    expect((await webhookRows(t)).at(-1)).toMatchObject({ outcome: "stale" });
  });

  test("a late connected from the last broadcast leaves a newly prepared one waiting (I1)", async () => {
    const t = setup();
    const { as } = await endedBroadcastA(t);
    const { sessionId: b } = await as.mutation(api.live.prepareSession, { ...prepareArgs(), title: "Second broadcast" });
    await deliver(t, liveEvent("connected", T0 + 1_000));
    expect(await t.run((ctx) => ctx.db.get("live_stream_sessions", b))).toMatchObject({ status: "waiting" });
    // B's own encoder, later than A's end, still moves it.
    await deliver(t, liveEvent("connected", T0 + 200_000));
    expect(await t.run((ctx) => ctx.db.get("live_stream_sessions", b))).toMatchObject({ status: "connecting" });
  });

  test("a drop before active ends the session as never live after the grace period (M2)", async () => {
    const t = setup();
    const { as, sessionId } = await prepared(t);
    await deliverAll(t, [liveEvent("connected", T0 + 1_000)]);
    // Run the processor only, not the 90 s check.
    await deliverNow(t, liveEvent("disconnected", T0 + 5_000));
    expect(await onlySession(t)).toMatchObject({ status: "connecting", lastEvent: "disconnected" });
    const config = await as.query(api.live.getBroadcastConfig, {});
    expect(config?.activeSession).toMatchObject({ status: "connecting", encoderDropped: true });

    await drain(t);
    const session = await onlySession(t);
    expect(session).toMatchObject({ _id: sessionId, status: "ended" });
    expect(session.startedAt).toBeUndefined();
    expect(session.endedAt).toBeTypeOf("number");
    expect(await livePosts(t, sessionId)).toHaveLength(0);
    expect(session.endedReason).toBe("never_live");
    // The Go Live page says why it closed, with what the creator prepared.
    expect(await as.query(api.live.getBroadcastConfig, {})).toMatchObject({
      activeSession: null,
      lastSession: { sessionId, status: "ended", endedReason: "never_live", title: "Trading live session", description: "Market analysis", visibility: "public", startedAt: null },
    });
  });

  test("an encoder that reconnects within the grace period keeps the session (M2)", async () => {
    const t = setup();
    const { as, sessionId } = await prepared(t);
    // Deliver the drop and the reconnect before the 90 s check can run.
    for (const event of [liveEvent("connected", T0 + 1_000), liveEvent("disconnected", T0 + 5_000), liveEvent("connected", T0 + 20_000)]) {
      await deliverNow(t, event);
    }
    expect((await as.query(api.live.getBroadcastConfig, {}))?.activeSession).toMatchObject({ status: "connecting", encoderDropped: false });
    await drain(t);
    expect(await onlySession(t)).toMatchObject({ _id: sessionId, status: "connecting", lastEvent: "connected" });
  });

  test("an early End then a ready that is still live waits for live_stream_completed (M3)", async () => {
    const t = setup();
    const { as, sessionId } = await prepared(t);
    await deliverAll(t, [liveEvent("connected", T0 + 1_000), liveEvent("active", T0 + 2_000, { assetId: ASSET })]);
    expect(await as.mutation(internal.live.channel.markEnded, { sessionId, onlyIfWaiting: false })).toBe("ended");
    await deliver(t, assetEvent("ready", T0 + 10_000, { isLive: true }));
    const originalPosts = await livePosts(t, sessionId);
    expect(originalPosts).toMatchObject([{ type: "live_announcement" }]);
    expect((await onlySession(t)).replayStatus).toBe("processing");
    await deliver(t, assetEvent("live_stream_completed", T0 + 12_000));
    expect((await onlySession(t)).replayStatus).toBe("ready");
    expect(await livePosts(t, sessionId)).toEqual(originalPosts);
  });

  test("a session's posts follow its visibility (M4)", async () => {
    const t = setup();
    const { as, sessionId, userId } = await prepared(t, "private");
    const fan = await signUp(t, "fan_one");
    const stranger = await signUp(t, "stranger_one");
    await fan.as.mutation(api.follows.follow, { userId });
    await drain(t);
    await deliverAll(t, [liveEvent("connected", T0 + 1_000), liveEvent("active", T0 + 2_000, { assetId: ASSET })]);
    const [announcement] = await livePosts(t, sessionId);
    expect(await feedPostIds(fan.as)).not.toContain(announcement!._id);

    // Widening reaches followers' feeds.
    await as.mutation(api.live.updateSession, { sessionId, visibility: "followers" });
    await drain(t);
    expect((await t.run((ctx) => ctx.db.get("posts", announcement!._id)))?.visibility).toBe("followers");
    expect(await feedPostIds(fan.as)).toContain(announcement!._id);
    expect(await stranger.as.query(api.posts.get, { postId: announcement!._id })).toBeNull();
    expect(await as.query(api.posts.count, { userId })).toBe(1);

    // Narrowing hides it at read time.
    await as.mutation(api.live.updateSession, { sessionId, visibility: "private" });
    expect(await feedPostIds(fan.as)).not.toContain(announcement!._id);
    expect(await fan.as.query(api.posts.get, { postId: announcement!._id })).toBeNull();

    // The announcement keeps the session's current visibility when the replay is ready.
    await as.mutation(api.live.updateSession, { sessionId, visibility: "public" });
    await deliverAll(t, [liveEvent("idle", T0 + 70_000), assetEvent("live_stream_completed", T0 + 71_000)]);
    expect(await stranger.as.query(api.posts.get, { postId: announcement!._id })).toMatchObject({
      visibility: "public",
      live: { replayStatus: "ready" },
    });
    expect(await as.query(api.posts.count, { userId })).toBe(1);
  });

  test("an asset with no active_asset_id match still finds its ended session (hardening)", async () => {
    const t = setup();
    const { sessionId } = await prepared(t);
    // Mux's `active` carried no active_asset_id.
    await deliverAll(t, [liveEvent("connected", T0 + 1_000), liveEvent("active", T0 + 2_000), liveEvent("idle", T0 + 70_000)]);
    expect((await onlySession(t)).muxAssetId).toBeUndefined();
    await deliver(t, assetEvent("live_stream_completed", T0 + 71_000, { createdAt: T0 + 2_000 }));
    expect(await onlySession(t)).toMatchObject({ muxAssetId: ASSET, replayStatus: "ready" });
    expect(await livePosts(t, sessionId)).toMatchObject([{ type: "live_announcement" }]);
  });

  test("an older ended session doesn't take a newer broadcast's asset (round 2, B)", async () => {
    const t = setup();
    // A went live without an asset ID and ended at T0 + 70 s; it never got an asset.
    await prepared(t);
    await deliverAll(t, [liveEvent("connected", T0 + 1_000), liveEvent("active", T0 + 2_000), liveEvent("idle", T0 + 70_000)]);
    const a = await onlySession(t);
    expect(a.muxAssetId).toBeUndefined();
    vi.spyOn(console, "log").mockImplementation(() => {});
    // The next broadcast's asset (created at T0 + 500 s) lands before its auto-created session.
    await deliver(t, assetEvent("created", T0 + 500_000, { assetId: "asset-b", createdAt: T0 + 500_000 }));
    expect((await onlySession(t)).muxAssetId).toBeUndefined();
    expect((await webhookRows(t)).at(-1)).toMatchObject({ outcome: "unknown_asset" });
  });

  test("an older broadcast's asset is not adopted by a newly prepared session (hardening)", async () => {
    const t = setup();
    const { as } = await prepared(t);
    await deliverAll(t, [liveEvent("connected", T0 + 1_000), liveEvent("active", T0 + 2_000)]);
    const first = await onlySession(t);
    await as.mutation(internal.live.channel.markEnded, { sessionId: first._id, onlyIfWaiting: false });
    vi.setSystemTime(Date.now() + 60_000);
    const { sessionId: b } = await as.mutation(api.live.prepareSession, { ...prepareArgs(), title: "Second broadcast" });
    // The first broadcast's recording, created before B was prepared.
    await deliver(t, assetEvent("live_stream_completed", T0 + 71_000, { createdAt: T0 + 2_000 }));
    expect((await t.run((ctx) => ctx.db.get("live_stream_sessions", b)))?.muxAssetId).toBeUndefined();
  });
});
