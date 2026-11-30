// Channel and session helpers for convex/live.ts, plus the internal functions its actions
// call. Who may do what: the channel's creator, or an admin, may fetch or reset its key and
// end its sessions; only the creator prepares and edits sessions. These rows hold IDs only:
// no stream key is ever passed to, returned from or stored by anything here.
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "../_generated/server";
import { requireUser } from "../lib/auth";
import { fail } from "../lib/errors";
import { profileForUser } from "../profiles/view";
import { maybePublishReplay } from "./livePosts";
import { mirrorLiveStream } from "./providers/mux/sanitize";
import { closeViewerRoom, FINAL_VIEWER_FIELDS } from "./presence";
import { isBroadcasting, isFinal, OPEN_STATUSES } from "./status";
import { sessionThumbnailUrl } from "./thumbnails";
import type { SessionView } from "./types";

/** The creator's channel, or null before live.ensureChannel. */
export async function channelOf(ctx: QueryCtx, creatorId: Id<"users">): Promise<Doc<"live_streams"> | null> {
  return await ctx.db
    .query("live_streams")
    .withIndex("by_creator", (q) => q.eq("creatorId", creatorId))
    .first();
}

/** The creator's open session (not ended or failed), or null. There is at most one. */
export async function openSessionOf(ctx: QueryCtx, creatorId: Id<"users">): Promise<Doc<"live_stream_sessions"> | null> {
  const found = await Promise.all(
    OPEN_STATUSES.map((status) =>
      ctx.db
        .query("live_stream_sessions")
        .withIndex("by_creator_and_status", (q) => q.eq("creatorId", creatorId).eq("status", status))
        .order("desc")
        .first(),
    ),
  );
  const open = found.filter((session) => session !== null);
  open.sort((a, b) => b.createdAt - a.createdAt);
  return open[0] ?? null;
}

/**
 * The channel's newest session if it is over and either had gone live or was closed
 * because its encoder dropped before going live. A discarded one doesn't count.
 */
export async function lastBroadcastOf(ctx: QueryCtx, streamId: Id<"live_streams">): Promise<Doc<"live_stream_sessions"> | null> {
  const latest = await ctx.db
    .query("live_stream_sessions")
    .withIndex("by_stream_and_created", (q) => q.eq("streamId", streamId))
    .order("desc")
    .first();
  if (latest === null || !isFinal(latest.status)) return null;
  return latest.startedAt !== undefined || latest.endedReason === "never_live" ? latest : null;
}

/** The channel's creator or an admin. */
export function canManageChannel(user: Doc<"users">, creatorId: Id<"users">): boolean {
  return user._id === creatorId || user.role === "admin";
}

export async function toSessionView(ctx: QueryCtx, session: Doc<"live_stream_sessions">): Promise<SessionView> {
  return {
    sessionId: session._id,
    title: session.title,
    description: session.description ?? null,
    visibility: session.visibility,
    ...(session.categoryId === undefined ? {} : { categoryId: session.categoryId }),
    status: session.status,
    encoderDropped: session.status === "connecting" && session.lastEvent === "disconnected",
    thumbnailAssetId: session.thumbnailAssetId ?? null,
    thumbnailUrl: await sessionThumbnailUrl(ctx, session.thumbnailAssetId),
    chatMode: session.chatMode,
    slowModeSeconds: session.slowModeSeconds,
    startedAt: session.startedAt ?? null,
    endedAt: session.endedAt ?? null,
    endedReason: session.endedReason ?? null,
    replayStatus: session.replayStatus ?? null,
    viewerCount: session.viewerCount,
    peakViewerCount: session.peakViewerCount,
    createdAt: session.createdAt,
  };
}

/** For live.ensureChannel: the caller, and their channel if they have one. */
export const channelForCaller = internalQuery({
  args: {},
  returns: v.object({
    userId: v.id("users"),
    hasProfile: v.boolean(),
    streamId: v.union(v.id("live_streams"), v.null()),
  }),
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const [profile, stream] = await Promise.all([profileForUser(ctx, user._id), channelOf(ctx, user._id)]);
    return { userId: user._id, hasProfile: profile !== null, streamId: stream?._id ?? null };
  },
});

/**
 * Records the caller's new Mux stream as their channel, and mirrors it (secrets stripped)
 * into the `mux` component in the same transaction. If a concurrent call already saved a
 * channel, that one is kept and `created` is false, so the caller deletes its duplicate.
 */
export const saveChannel = internalMutation({
  args: {
    liveStreamId: v.string(),
    signedPlaybackId: v.string(),
    mirror: v.record(v.string(), v.any()),
  },
  returns: v.object({ streamId: v.id("live_streams"), created: v.boolean() }),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const existing = await channelOf(ctx, user._id);
    if (existing !== null) return { streamId: existing._id, created: false };
    const now = Date.now();
    const streamId = await ctx.db.insert("live_streams", {
      creatorId: user._id,
      muxLiveStreamId: args.liveStreamId,
      muxSignedPlaybackId: args.signedPlaybackId,
      createdAt: now,
      updatedAt: now,
    });
    await mirrorLiveStream(ctx, args.mirror);
    return { streamId, created: true };
  },
});

/** For removePublicPlaybackIds: a page of channels, IDs only. */
export const channelsPage = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.object({
    page: v.array(v.object({ streamId: v.id("live_streams"), muxLiveStreamId: v.string() })),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const result = await ctx.db.query("live_streams").paginate({ numItems: 50, cursor: args.cursor });
    return {
      page: result.page.map((stream) => ({ streamId: stream._id, muxLiveStreamId: stream.muxLiveStreamId })),
      isDone: result.isDone,
      continueCursor: result.continueCursor,
    };
  },
});

/** Drops a channel's public playback ID from its row once Mux no longer has it. */
export const forgetPublicPlaybackId = internalMutation({
  args: { streamId: v.id("live_streams") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const stream = await ctx.db.get("live_streams", args.streamId);
    if (stream !== null && stream.muxPlaybackId !== undefined) {
      await ctx.db.patch("live_streams", stream._id, { muxPlaybackId: undefined, updatedAt: Date.now() });
    }
    return null;
  },
});

/**
 * For live.getStreamKey / resetStreamKey: the Mux stream behind `streamId` (default: the
 * caller's own channel). `NOT_FOUND` without one, `FORBIDDEN` unless the caller owns it or
 * is an admin.
 */
export const streamForKeyAccess = internalQuery({
  args: { streamId: v.optional(v.id("live_streams")) },
  returns: v.object({ muxLiveStreamId: v.string() }),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const stream = args.streamId === undefined ? await channelOf(ctx, user._id) : await ctx.db.get("live_streams", args.streamId);
    if (stream === null) return fail("NOT_FOUND", "Set up your channel first.");
    if (!canManageChannel(user, stream.creatorId)) return fail("FORBIDDEN");
    return { muxLiveStreamId: stream.muxLiveStreamId };
  },
});

/** How long ingest stays paused after a broadcast is ended from the app. */
export const INGEST_COOLDOWN_MS = 5 * 60_000;
/** Waits before each retry of a failed re-enable; after the last one the channel stays paused. */
export const REENABLE_RETRY_MS: readonly number[] = [30_000, 2 * 60_000, 10 * 60_000];

/**
 * When a paused channel reopens on its own: the end of the cool-down. Null when it isn't
 * paused, or when an admin's emergency end holds it (`ingestHeld`: no automatic re-enable).
 */
export function reopensAt(stream: Doc<"live_streams">): number | null {
  if (stream.ingestDisabledAt === undefined || stream.ingestHeld === true) return null;
  return stream.ingestDisabledAt + INGEST_COOLDOWN_MS;
}

/** For live.endSession: the session's state and its Mux stream. Creator or admin only. */
export const sessionForEnd = internalQuery({
  args: { sessionId: v.id("live_stream_sessions") },
  returns: v.object({
    final: v.boolean(),
    broadcasting: v.boolean(),
    muxLiveStreamId: v.string(),
  }),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const session = await ctx.db.get("live_stream_sessions", args.sessionId);
    if (session === null) return fail("NOT_FOUND");
    if (!canManageChannel(user, session.creatorId)) return fail("FORBIDDEN");
    const stream = await ctx.db.get("live_streams", session.streamId);
    if (stream === null) return fail("NOT_FOUND");
    return { final: isFinal(session.status), broadcasting: isBroadcasting(session.status), muxLiveStreamId: stream.muxLiveStreamId };
  },
});

/**
 * Step 1 of ending a broadcast: records the pause (`ingestDisabledAt`) and schedules the
 * re-enable after the cool-down, before Mux is asked to disable. A crash or a failed
 * disable after this still leaves the re-enable to run, and enabling an enabled stream is
 * harmless. A later pause supersedes this one (the older re-enable then does nothing).
 * It does nothing for a session that is already final (an emergency end ends its session
 * in the hold's own transaction, so a racing End never replaces that hold). Pausing a
 * later broadcast clears an old hold (`ingestHeld`).
 */
export const pauseIngest = internalMutation({
  args: { sessionId: v.id("live_stream_sessions") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const session = await ctx.db.get("live_stream_sessions", args.sessionId);
    if (session === null) return fail("NOT_FOUND");
    if (!canManageChannel(user, session.creatorId)) return fail("FORBIDDEN");
    // Already over: nothing to pause. This is what keeps an emergency end's hold, since
    // moderation.emergencyEnd makes the session final in the same transaction as the hold.
    if (isFinal(session.status)) return null;
    const now = Date.now();
    // A later broadcast's End replaces an old hold with an ordinary pause and its re-enable.
    await ctx.db.patch("live_streams", session.streamId, { ingestDisabledAt: now, ingestHeld: undefined, updatedAt: now });
    await ctx.scheduler.runAfter(INGEST_COOLDOWN_MS, internal.live.channel.reenableIngest, {
      streamId: session.streamId,
      disabledAt: now,
      attempt: 0,
    });
    return null;
  },
});

/**
 * Marks the session ended (and publishes its replay if the recording is already ready). A
 * no-op once it is final, so a late call never moves it back.
 * With `onlyIfWaiting` (discarding a prepared broadcast, no Mux call made) it leaves a
 * session that has started broadcasting meanwhile alone and says so.
 */
export const markEnded = internalMutation({
  args: { sessionId: v.id("live_stream_sessions"), onlyIfWaiting: v.boolean() },
  returns: v.union(v.literal("ended"), v.literal("already_final"), v.literal("broadcasting")),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const session = await ctx.db.get("live_stream_sessions", args.sessionId);
    if (session === null) return fail("NOT_FOUND");
    if (!canManageChannel(user, session.creatorId)) return fail("FORBIDDEN");
    if (isFinal(session.status)) return "already_final";
    if (args.onlyIfWaiting && session.status !== "waiting") return "broadcasting";
    await finishSession(ctx, session);
    return "ended";
  },
});

/**
 * Marks an open session `ended` now: off the list, its viewer room cleared, and its
 * replay published if the recording is already ready. Callers have checked who asks and
 * that it isn't final (markEnded, moderation.emergencyEnd).
 */
export async function finishSession(ctx: MutationCtx, session: Doc<"live_stream_sessions">): Promise<void> {
  const now = Date.now();
  await ctx.db.patch("live_stream_sessions", session._id, { status: "ended", listed: false, endedAt: now, updatedAt: now, ...FINAL_VIEWER_FIELDS });
  await closeViewerRoom(ctx, session._id);
  // A recording that finished before this landed (Mux went idle once ingest was disabled).
  await maybePublishReplay(ctx, (await ctx.db.get("live_stream_sessions", session._id))!);
}

/** Ends an open broadcast and holds its encoder until the creator prepares a new session. */
export async function holdAndFinishSession(ctx: MutationCtx, session: Doc<"live_stream_sessions">): Promise<void> {
  if (isFinal(session.status)) return;
  const stream = await ctx.db.get("live_streams", session.streamId);
  if (stream !== null) {
    const now = Date.now();
    await ctx.db.patch("live_streams", stream._id, { ingestDisabledAt: now, ingestHeld: true, updatedAt: now });
    await ctx.scheduler.runAfter(0, internal.moderation.holdIngest, { streamId: stream._id, disabledAt: now, attempt: 0 });
  }
  await finishSession(ctx, session);
}

/**
 * Turns a paused channel's ingest back on at Mux, then clears the pause. Scheduled
 * INGEST_COOLDOWN_MS after an end, and at once by prepareSession. Its args are the row ID
 * and the pause it was scheduled for: if the channel was re-enabled or paused again since,
 * it does nothing. A failed enable retries on REENABLE_RETRY_MS and, after the last try,
 * leaves the channel paused (the Go Live page shows it; preparing a broadcast tries again).
 */
export const reenableIngest = internalAction({
  args: { streamId: v.id("live_streams"), disabledAt: v.number(), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const stream = await ctx.runQuery(internal.live.channel.streamById, { streamId: args.streamId });
    if (stream === null || stream.ingestDisabledAt !== args.disabledAt) return null;
    try {
      await ctx.runAction(internal.live.providers.mux.client.setStreamEnabled, {
        muxLiveStreamId: stream.muxLiveStreamId,
        enabled: true,
      });
    } catch {
      const wait = REENABLE_RETRY_MS[args.attempt];
      console.error(`reenableIngest: Mux enable failed for live stream ${stream.muxLiveStreamId} (attempt ${args.attempt + 1})`);
      if (wait !== undefined) {
        await ctx.scheduler.runAfter(wait, internal.live.channel.reenableIngest, { ...args, attempt: args.attempt + 1 });
      }
      return null;
    }
    // A newer pause (another end) may have landed while Mux was enabling. That pause's
    // hard stop wins: disable again and leave its flag for its own re-enable.
    const after = await ctx.runQuery(internal.live.channel.streamById, { streamId: args.streamId });
    if (after !== null && after.ingestDisabledAt !== null && after.ingestDisabledAt !== args.disabledAt) {
      await ctx.runAction(internal.live.providers.mux.client.setStreamEnabled, {
        muxLiveStreamId: after.muxLiveStreamId,
        enabled: false,
      });
      return null;
    }
    await ctx.runMutation(internal.live.channel.clearIngestDisabled, { streamId: args.streamId, disabledAt: args.disabledAt });
    return null;
  },
});

export const streamById = internalQuery({
  args: { streamId: v.id("live_streams") },
  returns: v.union(v.object({ muxLiveStreamId: v.string(), ingestDisabledAt: v.union(v.number(), v.null()) }), v.null()),
  handler: async (ctx, args) => {
    const stream = await ctx.db.get("live_streams", args.streamId);
    if (stream === null) return null;
    return { muxLiveStreamId: stream.muxLiveStreamId, ingestDisabledAt: stream.ingestDisabledAt ?? null };
  },
});

/** Clears the pause only if it is still the one the re-enable was for. */
export const clearIngestDisabled = internalMutation({
  args: { streamId: v.id("live_streams"), disabledAt: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const stream = await ctx.db.get("live_streams", args.streamId);
    if (stream !== null && stream.ingestDisabledAt === args.disabledAt) {
      await ctx.db.patch("live_streams", stream._id, { ingestDisabledAt: undefined, ingestHeld: undefined, updatedAt: Date.now() });
    }
    return null;
  },
});
