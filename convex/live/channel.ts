// Channel and session helpers for convex/live.ts, plus the internal functions its actions
// call. Who may do what: the channel's creator, or an admin, may fetch or reset its key and
// end its sessions; only the creator prepares and edits sessions. These rows hold IDs only:
// no stream key is ever passed to, returned from or stored by anything here.
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type QueryCtx } from "../_generated/server";
import { requireUser } from "../lib/auth";
import { fail } from "../lib/errors";
import { imageUrl } from "../media/assets";
import { profileForUser } from "../profiles/view";
import { mirrorLiveStream } from "./providers/mux/sanitize";
import { OPEN_STATUSES } from "./status";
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
    status: session.status,
    thumbnailAssetId: session.thumbnailAssetId ?? null,
    thumbnailUrl: await imageUrl(ctx, session.thumbnailAssetId),
    chatMode: session.chatMode,
    slowModeSeconds: session.slowModeSeconds,
    startedAt: session.startedAt ?? null,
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
    publicPlaybackId: v.string(),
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
      muxPlaybackId: args.publicPlaybackId,
      muxSignedPlaybackId: args.signedPlaybackId,
      createdAt: now,
      updatedAt: now,
    });
    await mirrorLiveStream(ctx, args.mirror);
    return { streamId, created: true };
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

/** For live.endSession: the session's state and its Mux stream. Creator or admin only. */
export const sessionForEnd = internalQuery({
  args: { sessionId: v.id("live_stream_sessions") },
  returns: v.object({
    status: v.string(),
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
    const final = session.status === "ended" || session.status === "failed";
    const broadcasting = session.status === "connecting" || session.status === "live" || session.status === "reconnecting";
    return { status: session.status, final, broadcasting, muxLiveStreamId: stream.muxLiveStreamId };
  },
});

/**
 * Marks the session ended (a no-op once it is final, so a late call never moves it back)
 * and, when endSession disabled ingest on Mux, records that so prepareSession re-enables it.
 */
export const markEnded = internalMutation({
  args: { sessionId: v.id("live_stream_sessions"), ingestDisabled: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const session = await ctx.db.get("live_stream_sessions", args.sessionId);
    if (session === null) return fail("NOT_FOUND");
    if (!canManageChannel(user, session.creatorId)) return fail("FORBIDDEN");
    const now = Date.now();
    if (args.ingestDisabled) await ctx.db.patch("live_streams", session.streamId, { ingestDisabled: true, updatedAt: now });
    if (session.status === "ended" || session.status === "failed") return null;
    await ctx.db.patch("live_stream_sessions", session._id, { status: "ended", endedAt: now, updatedAt: now });
    return null;
  },
});

/**
 * Scheduled by prepareSession when the channel's ingest was disabled by endSession: turns
 * it back on at Mux, then clears the flag. Its args are the stream's row ID only. A failure
 * leaves the flag set, so the next prepareSession tries again.
 */
export const reenableIngest = internalAction({
  args: { streamId: v.id("live_streams") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const stream = await ctx.runQuery(internal.live.channel.streamById, { streamId: args.streamId });
    if (stream === null || !stream.ingestDisabled) return null;
    await ctx.runAction(internal.live.providers.mux.client.setStreamEnabled, {
      muxLiveStreamId: stream.muxLiveStreamId,
      enabled: true,
    });
    await ctx.runMutation(internal.live.channel.clearIngestDisabled, { streamId: args.streamId });
    return null;
  },
});

export const streamById = internalQuery({
  args: { streamId: v.id("live_streams") },
  returns: v.union(v.object({ muxLiveStreamId: v.string(), ingestDisabled: v.boolean() }), v.null()),
  handler: async (ctx, args) => {
    const stream = await ctx.db.get("live_streams", args.streamId);
    if (stream === null) return null;
    return { muxLiveStreamId: stream.muxLiveStreamId, ingestDisabled: stream.ingestDisabled === true };
  },
});

export const clearIngestDisabled = internalMutation({
  args: { streamId: v.id("live_streams") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const stream = await ctx.db.get("live_streams", args.streamId);
    if (stream?.ingestDisabled === true) {
      await ctx.db.patch("live_streams", stream._id, { ingestDisabled: undefined, updatedAt: Date.now() });
    }
    return null;
  },
});
