// Mux webhooks (PLAN §18): `POST /webhooks/mux` (registered in convex/http.ts) and the
// processor it schedules.
//
// The HTTP action only verifies, stores and schedules, then answers 200: it makes no Mux
// call and moves no session. The raw body is verified before it is parsed; a bad or missing
// signature is a 401 and nothing is stored. The event is stored once per Mux event ID in
// `webhook_events` with every secret stripped (a live-stream payload carries `stream_key`),
// and the processor is scheduled with that row's ID only.
//
// The processor applies the event: live-stream events move the creator's open session
// (live/stateMachine.ts). Every event it doesn't drop sets the session's `lastEventAt`, even
// one that moves nothing, and an event older than that is dropped (S15). Asset
// events track the recording, and both keep the `mux` component's mirror current through
// live/providers/mux/sanitize.ts. It never moves a session backwards, never reopens an
// ended one, and writes each session's announcement and replay post at most once
// (Review Focus 1). Unknown streams and event types are stored and logged by event ID only.
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { httpAction, internalMutation, type MutationCtx } from "../_generated/server";
import { vWebhookProvider } from "../infra/schema";
import { profileForUser } from "../profiles/view";
import { openSessionOf } from "./channel";
import { liveHooks } from "./hooks";
import { ensureLivePost, maybePublishReplay } from "./livePosts";
import { muxWebhookSecret } from "./providers/mux/config";
import { mirrorAsset, mirrorLiveStream, stripSecrets } from "./providers/mux/sanitize";
import { verifyMuxWebhook, WebhookPayloadError, WebhookSignatureError } from "./providers/mux/webhooks";
import type { WebhookEvent } from "./providers/types";
import { SESSION_TITLE_MAX } from "./rules";
import { isStaleEvent, muxLiveEventOf, nextStatus, type MuxLiveEvent } from "./stateMachine";
import { isFinal } from "./status";

const LOG = "webhooks/mux:";

/** `POST /webhooks/mux`: verify, store once, schedule, 200. */
export const muxWebhook = httpAction(async (ctx, req) => {
  const body = await req.text();
  let event: WebhookEvent;
  try {
    event = await verifyMuxWebhook(req.headers, body, muxWebhookSecret());
  } catch (error) {
    if (error instanceof WebhookSignatureError) {
      console.warn(`${LOG} rejected: ${error.message}`);
      return new Response("Invalid signature", { status: 401 });
    }
    if (error instanceof WebhookPayloadError) return new Response("Bad payload", { status: 400 });
    throw error;
  }
  await ctx.runMutation(internal.live.webhooks.receive, {
    provider: "mux",
    eventId: event.id,
    type: event.type,
    ...(event.objectId === undefined ? {} : { objectId: event.objectId }),
    occurredAt: event.createdAt,
    // Stripped here, so not even this mutation's args carry a stream key.
    payload: JSON.stringify(stripSecrets(event.raw)),
  });
  return new Response(null, { status: 200 });
});

/** Stores a verified event unless its ID was seen before, and schedules its processing. */
export const receive = internalMutation({
  args: {
    provider: vWebhookProvider,
    eventId: v.string(),
    type: v.string(),
    objectId: v.optional(v.string()),
    occurredAt: v.number(),
    payload: v.string(),
  },
  returns: v.object({ duplicate: v.boolean() }),
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("webhook_events")
      .withIndex("by_provider_event", (q) => q.eq("provider", args.provider).eq("eventId", args.eventId))
      .first();
    if (existing !== null) return { duplicate: true };
    const eventId = await ctx.db.insert("webhook_events", { ...args, receivedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.live.webhooks.process, { eventId });
    return { duplicate: false };
  },
});

/** What processing did with an event, stored on its row (and logged unless `applied`). */
type Outcome =
  | "applied"
  | "mirrored"
  | "no_change"
  | "stale"
  | "no_open_session"
  | "ingest_paused"
  | "unknown_stream"
  | "unknown_asset"
  | "unhandled_type";

/**
 * Applies one stored event. Sets `processedAt` (and `outcome`) only when it succeeds; a
 * row already processed is left alone.
 */
export const process = internalMutation({
  args: { eventId: v.id("webhook_events") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db.get("webhook_events", args.eventId);
    if (row === null || row.processedAt !== undefined) return null;
    const event: unknown = JSON.parse(row.payload);
    const data = isRecord(event) && isRecord(event.data) ? event.data : {};
    let outcome: Outcome;
    if (row.type.startsWith("video.live_stream.")) outcome = await processLiveStreamEvent(ctx, row, data);
    else if (row.type.startsWith("video.asset.")) outcome = await processAssetEvent(ctx, row, data);
    else outcome = "unhandled_type";
    if (outcome !== "applied" && outcome !== "mirrored") console.log(`${LOG} ${outcome} ${row.eventId} (${row.type})`);
    await ctx.db.patch("webhook_events", row._id, { processedAt: Date.now(), outcome });
    return null;
  },
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringField(data: Record<string, unknown>, key: string): string | undefined {
  const value = data[key];
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** The mirror is a copy: a failed upsert is logged and doesn't stop the session update. */
async function mirror(row: Doc<"webhook_events">, write: () => Promise<unknown>): Promise<void> {
  try {
    await write();
  } catch {
    console.error(`${LOG} mirror update failed for ${row.eventId} (${row.type})`);
  }
}

async function channelByMuxId(ctx: MutationCtx, muxLiveStreamId: string): Promise<Doc<"live_streams"> | null> {
  return await ctx.db
    .query("live_streams")
    .withIndex("by_mux_live_stream", (q) => q.eq("muxLiveStreamId", muxLiveStreamId))
    .first();
}

/** The channel's open session (openSessionOf: OCC-safe against prepareSession), or null. */
async function openSessionOn(ctx: MutationCtx, stream: Doc<"live_streams">): Promise<Doc<"live_stream_sessions"> | null> {
  const session = await openSessionOf(ctx, stream.creatorId);
  return session !== null && session.streamId === stream._id ? session : null;
}

async function processLiveStreamEvent(ctx: MutationCtx, row: Doc<"webhook_events">, data: Record<string, unknown>): Promise<Outcome> {
  const muxLiveStreamId = stringField(data, "id") ?? row.objectId;
  const stream = muxLiveStreamId === undefined ? null : await channelByMuxId(ctx, muxLiveStreamId);
  if (stream === null) return "unknown_stream";
  const event = muxLiveEventOf(row.type);
  const outcome = event === null ? "mirrored" : await applyLiveEvent(ctx, stream, event, row.occurredAt, data);
  // A stale event's snapshot is older than what the mirror already has.
  if (outcome !== "stale") await mirror(row, () => mirrorLiveStream(ctx, data));
  return outcome;
}

/**
 * True when the channel's newest session is over and ended after `occurredAt`: the event
 * belongs to that broadcast (it arrived late) and must not open a new one.
 */
async function endedSince(ctx: MutationCtx, stream: Doc<"live_streams">, occurredAt: number): Promise<boolean> {
  const latest = await ctx.db
    .query("live_stream_sessions")
    .withIndex("by_stream_and_created", (q) => q.eq("streamId", stream._id))
    .order("desc")
    .first();
  if (latest === null || !isFinal(latest.status)) return false;
  return occurredAt < Math.max(latest.endedAt ?? 0, latest.lastEventAt ?? 0);
}

/** "<displayName> is live", public, for an encoder that connected without a prepared broadcast. */
async function openUnpreparedSession(ctx: MutationCtx, stream: Doc<"live_streams">): Promise<Doc<"live_stream_sessions">> {
  const profile = await profileForUser(ctx, stream.creatorId);
  const suffix = " is live";
  const name = (profile?.displayName ?? profile?.username ?? "").slice(0, SESSION_TITLE_MAX - suffix.length).trim();
  const now = Date.now();
  const sessionId = await ctx.db.insert("live_stream_sessions", {
    streamId: stream._id,
    creatorId: stream.creatorId,
    title: name === "" ? "Live now" : `${name}${suffix}`,
    status: "waiting",
    visibility: "public",
    chatMode: "open",
    slowModeSeconds: 0,
    viewerCount: 0,
    peakViewerCount: 0,
    createdAt: now,
    updatedAt: now,
  });
  return (await ctx.db.get("live_stream_sessions", sessionId))!;
}

/**
 * Moves the channel's open session for `event`. With no open session, a `connected` or
 * `active` opens one, unless ingest is paused (the creator ended from the app and OBS is
 * still retrying) or the event predates the last broadcast's end. Any other event without
 * an open session (an `idle` after an app End, say) changes nothing.
 */
async function applyLiveEvent(
  ctx: MutationCtx,
  stream: Doc<"live_streams">,
  event: MuxLiveEvent,
  occurredAt: number,
  data: Record<string, unknown>,
): Promise<Outcome> {
  let session = await openSessionOn(ctx, stream);
  if (session === null) {
    if (event !== "connected" && event !== "active") return "no_open_session";
    if (stream.ingestDisabledAt !== undefined) return "ingest_paused";
    if (await endedSince(ctx, stream, occurredAt)) return "stale";
    session = await openUnpreparedSession(ctx, stream);
  }
  if (isStaleEvent(occurredAt, session.lastEventAt)) return "stale";
  const next = nextStatus(session.status, event);
  if (next === null) {
    // Still the newest word on the session (an `active` while live says it was live
    // then), so anything older that arrives after it is dropped.
    await ctx.db.patch("live_stream_sessions", session._id, { lastEventAt: occurredAt, updatedAt: Date.now() });
    return "no_change";
  }

  const firstLive = next === "live" && session.startedAt === undefined;
  const assetId = event === "active" && session.muxAssetId === undefined ? stringField(data, "active_asset_id") : undefined;
  await ctx.db.patch("live_stream_sessions", session._id, {
    status: next,
    lastEventAt: occurredAt,
    updatedAt: Date.now(),
    ...(firstLive ? { startedAt: occurredAt } : {}),
    ...(next === "ended" ? { endedAt: occurredAt } : {}),
    ...(assetId === undefined ? {} : { muxAssetId: assetId, replayStatus: session.replayStatus ?? "processing" }),
  });
  const updated = (await ctx.db.get("live_stream_sessions", session._id))!;
  if (firstLive) {
    await ensureLivePost(ctx, updated, "live_announcement");
    await liveHooks.onLiveStarted(ctx, updated._id);
  }
  if (next === "ended") await maybePublishReplay(ctx, updated);
  return "applied";
}

/** The asset's public and signed playback IDs (S19). */
function playbackIdsOf(data: Record<string, unknown>): { replayPublicPlaybackId?: string; replaySignedPlaybackId?: string } {
  const ids = Array.isArray(data.playback_ids) ? data.playback_ids.filter(isRecord) : [];
  const find = (policy: string) => ids.find((entry) => entry.policy === policy && typeof entry.id === "string")?.id as string | undefined;
  const publicId = find("public");
  const signedId = find("signed");
  return {
    ...(publicId === undefined ? {} : { replayPublicPlaybackId: publicId }),
    ...(signedId === undefined ? {} : { replaySignedPlaybackId: signedId }),
  };
}

/**
 * The session an asset event is about: the one whose `muxAssetId` it is, else (an asset
 * event that beat `active` here) the channel's open session if it has no asset yet.
 */
async function sessionForAsset(ctx: MutationCtx, assetId: string, data: Record<string, unknown>): Promise<Doc<"live_stream_sessions"> | null> {
  const owner = await ctx.db
    .query("live_stream_sessions")
    .withIndex("by_mux_asset", (q) => q.eq("muxAssetId", assetId))
    .first();
  if (owner !== null) return owner;
  const muxLiveStreamId = stringField(data, "live_stream_id");
  const stream = muxLiveStreamId === undefined ? null : await channelByMuxId(ctx, muxLiveStreamId);
  if (stream === null) return null;
  const open = await openSessionOn(ctx, stream);
  if (open === null || open.muxAssetId !== undefined) return null;
  await ctx.db.patch("live_stream_sessions", open._id, { muxAssetId: assetId, replayStatus: "processing", updatedAt: Date.now() });
  return (await ctx.db.get("live_stream_sessions", open._id))!;
}

/**
 * Tracks a session's recording. `live_stream_completed` means it finished recording, and so
 * does `ready` once the session has ended (a `ready` during the broadcast is the live
 * asset becoming playable). `errored` fails the replay for good. The replay post follows
 * (maybePublishReplay). Other asset events only update the mirror.
 */
async function processAssetEvent(ctx: MutationCtx, row: Doc<"webhook_events">, data: Record<string, unknown>): Promise<Outcome> {
  const assetId = stringField(data, "id") ?? row.objectId;
  const session = assetId === undefined ? null : await sessionForAsset(ctx, assetId, data);
  if (session === null) return "unknown_asset";
  await mirror(row, () => mirrorAsset(ctx, data));

  if (row.type === "video.asset.errored") {
    if (session.replayStatus === "failed") return "no_change";
    await ctx.db.patch("live_stream_sessions", session._id, { replayStatus: "failed", updatedAt: Date.now() });
    return "applied";
  }
  const completed = row.type === "video.asset.live_stream_completed";
  if (!completed && row.type !== "video.asset.ready") return "mirrored";
  if (session.replayStatus === "failed") return "no_change";
  const recorded = completed || session.status === "ended";
  await ctx.db.patch("live_stream_sessions", session._id, {
    ...playbackIdsOf(data),
    replayStatus: recorded ? "ready" : (session.replayStatus ?? "processing"),
    updatedAt: Date.now(),
  });
  await maybePublishReplay(ctx, (await ctx.db.get("live_stream_sessions", session._id))!);
  return "applied";
}
