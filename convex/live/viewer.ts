// What viewers get (Task 15): the views behind live.getForViewer, live.listLive,
// live.liveNow and live.listReplays, and the access re-check live.getPlaybackToken runs.
// Who may watch is decided by live/access.ts alone.
//
// Playback IDs: a public session on a public account plays its public ID; every other
// session plays the signed ID, and only through a token from live.getPlaybackToken. That
// holds for replays too (the replay asset's two IDs, S19), and access is checked on every
// read, so a session that has since gone followers-only stops serving its public ID.
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { internalQuery, type QueryCtx } from "../_generated/server";
import { profileCard } from "../graph/people";
import { getCurrentUser } from "../lib/auth";
import { fail } from "../lib/errors";
import { sessionAccess, type SessionAccess } from "./access";
import { isFinal, isOnAir } from "./status";
import { sessionThumbnailUrl } from "./thumbnails";
import type { LiveCard, LiveNow, ReplayCard, StreamType, ViewerPhase, ViewerResult, ViewerSessionView } from "./types";

/** What there is to watch, and the ID that would play it (null when nothing can). */
export async function playableOf(
  ctx: QueryCtx,
  session: Doc<"live_stream_sessions">,
  publicPlayback: boolean,
): Promise<{ phase: ViewerPhase; playbackId: string | null; streamType: StreamType }> {
  if (!isFinal(session.status)) {
    if (!isOnAir(session.status)) return { phase: "upcoming", playbackId: null, streamType: "live" };
    const stream = await ctx.db.get("live_streams", session.streamId);
    const playbackId = stream === null ? null : publicPlayback ? stream.muxPlaybackId : stream.muxSignedPlaybackId;
    return { phase: "live", playbackId, streamType: "live" };
  }
  if (session.startedAt === undefined) return { phase: "replay_unavailable", playbackId: null, streamType: "on-demand" };
  if (session.replayStatus === "processing") return { phase: "replay_processing", playbackId: null, streamType: "on-demand" };
  const replayId = publicPlayback ? session.replayPublicPlaybackId : session.replaySignedPlaybackId;
  if (session.replayStatus !== "ready" || replayId === undefined) {
    return { phase: "replay_unavailable", playbackId: null, streamType: "on-demand" };
  }
  return { phase: "replay", playbackId: replayId, streamType: "on-demand" };
}

async function toViewerSession(ctx: QueryCtx, session: Doc<"live_stream_sessions">): Promise<ViewerSessionView> {
  return {
    sessionId: session._id,
    title: session.title,
    description: session.description ?? null,
    status: session.status,
    visibility: session.visibility,
    thumbnailUrl: await sessionThumbnailUrl(ctx, session.thumbnailAssetId),
    startedAt: session.startedAt ?? null,
    endedAt: session.endedAt ?? null,
    viewerCount: session.viewerCount,
  };
}

/** live.getForViewer for `viewer` (null when signed out). */
export async function viewerResult(
  ctx: QueryCtx,
  viewer: Doc<"users"> | null,
  session: Doc<"live_stream_sessions"> | null,
): Promise<ViewerResult> {
  if (session === null) return null;
  const access = await sessionAccess(ctx, viewer, session);
  if (access.kind === "hidden") return null;
  const creator = await profileCard(ctx, session.creatorId, viewer?._id ?? null);
  if (creator === null) return null;
  if (access.kind === "denied") return { access: "denied", reason: access.reason, creator };
  const { phase, playbackId, streamType } = await playableOf(ctx, session, access.publicPlayback);
  return {
    access: "granted",
    session: await toViewerSession(ctx, session),
    creator,
    isCreator: access.isCreator,
    phase,
    playback:
      playbackId === null ? null : access.publicPlayback ? { kind: "public", playbackId, streamType } : { kind: "signed", streamType },
  };
}

/** A /live card for a session the viewer may watch, else null. */
export async function liveCardFor(
  ctx: QueryCtx,
  viewer: Doc<"users"> | null,
  session: Doc<"live_stream_sessions">,
  access: SessionAccess,
): Promise<LiveCard | null> {
  if (access.kind !== "granted") return null;
  const creator = await profileCard(ctx, session.creatorId, viewer?._id ?? null);
  if (creator === null) return null;
  return {
    sessionId: session._id,
    title: session.title,
    status: session.status,
    startedAt: session.startedAt ?? null,
    viewerCount: session.viewerCount,
    thumbnailUrl: await sessionThumbnailUrl(ctx, session.thumbnailAssetId),
    creator,
  };
}

export async function liveNowView(ctx: QueryCtx, session: Doc<"live_stream_sessions">): Promise<LiveNow> {
  return {
    sessionId: session._id,
    title: session.title,
    status: session.status,
    startedAt: session.startedAt ?? null,
    viewerCount: session.viewerCount,
    thumbnailUrl: await sessionThumbnailUrl(ctx, session.thumbnailAssetId),
  };
}

export async function replayCardOf(ctx: QueryCtx, session: Doc<"live_stream_sessions">): Promise<ReplayCard> {
  return {
    sessionId: session._id,
    title: session.title,
    startedAt: session.startedAt ?? null,
    endedAt: session.endedAt ?? null,
    thumbnailUrl: await sessionThumbnailUrl(ctx, session.thumbnailAssetId),
  };
}

/**
 * For live.getPlaybackToken: access checked again, as the caller, then the signed ID to
 * sign. `NOT_FOUND` for a missing or hidden session, `BANNED`, `FORBIDDEN` (followers
 * only), `VALIDATION` for a session that plays publicly (it never gets a token) or has
 * nothing to play.
 */
export const playbackTarget = internalQuery({
  args: { sessionId: v.id("live_stream_sessions") },
  returns: v.object({ playbackId: v.string() }),
  handler: async (ctx, args) => {
    const viewer = await getCurrentUser(ctx);
    const session = await ctx.db.get("live_stream_sessions", args.sessionId);
    if (session === null) return fail("NOT_FOUND");
    const access = await sessionAccess(ctx, viewer, session);
    if (access.kind === "hidden") return fail("NOT_FOUND");
    if (access.kind === "denied") return access.reason === "banned" ? fail("BANNED") : fail("FORBIDDEN");
    if (access.publicPlayback) return fail("VALIDATION", "This broadcast plays without a token.");
    const { playbackId } = await playableOf(ctx, session, false);
    if (playbackId === null) return fail("VALIDATION", "There's nothing to play yet.");
    return { playbackId };
  },
});
