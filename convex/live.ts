// Live: a creator's channel (one persistent Mux live stream, PLAN §18 Strategy B) and its
// broadcasts (`live_stream_sessions`). Mux calls happen in the Node-runtime internal
// actions of live/providers/mux/client.ts, after the checks here.
//
// Stream keys (Review Focus 5): never stored in Convex, never returned by a query. Only
// getStreamKey and resetStreamKey return one, fetched from Mux inside the action, to the
// channel's creator or an admin. They don't write it, schedule it or log it.
import { paginationOptsValidator, paginationResultValidator, type PaginationResult } from "convex/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { activeCategory } from "./discovery/configuration";
import type { Id } from "./_generated/dataModel";
import { action, mutation, query, type MutationCtx } from "./_generated/server";
import { authorAccessCache, isBlockedEither } from "./lib/visibility";
import { sessionAccess } from "./live/access";
import { getCurrentUser, requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { vVisibility } from "./lib/validators";
import { channelOf, lastBroadcastOf, openSessionOf, reopensAt, toSessionView } from "./live/channel";
import { muxApiConfigured, requireMuxApi, requireMuxSigning, STREAMING_NOT_CONFIGURED } from "./live/providers/mux/config";
import { followSessionVisibility, refreshSessionCards } from "./live/livePosts";
import { MUX_RTMP_URL } from "./live/providers/mux/types";
import { sessionDescriptionProblem, sessionTitleProblem } from "./live/rules";
import { isFinal, isListed, isOnAir } from "./live/status";
import { isTabToken, viewerKeyOf, viewerPresence } from "./live/presence";
import { thumbnailImageProblem } from "./live/thumbnails";
import type { BroadcastConfig, LiveCard, LiveNow, PlaybackTokens, ReplayCard, VideoDownload, ViewerResult } from "./live/types";
import { vLiveCard, vVideoDownload } from "./live/types";
import { liveCardFor, liveNowView, replayCardOf, viewerResult } from "./live/viewer";
import { requireOwnReadyImage } from "./media/assets";
import { isChannelBanned } from "./moderation/bans";
import { isListedModerator, logAction, requireCreator } from "./moderation/channel";
import { MODERATORS_MAX } from "./moderation/rules";
import { profileForUser } from "./profiles/view";

export { isFinal };

/**
 * Creates the caller's channel on first use: a Mux live stream with public and signed
 * playback, a 60 s reconnect window and low latency. Later calls return the same channel.
 * Needs a claimed username. `VALIDATION` "Streaming isn't set up yet" without Mux
 * credentials.
 */
export const ensureChannel = action({
  args: {},
  handler: async (ctx): Promise<{ streamId: Id<"live_streams">; rtmpUrl: string }> => {
    const caller = await ctx.runQuery(internal.live.channel.channelForCaller, {});
    if (caller.streamId !== null) return { streamId: caller.streamId, rtmpUrl: MUX_RTMP_URL };
    if (!caller.hasProfile) return fail("VALIDATION", "Choose a username before you set up a channel.");
    requireMuxApi();

    const created = await ctx.runAction(internal.live.providers.mux.client.createStream, { passthrough: caller.userId });
    // Drops the Mux stream this call made when it doesn't become the channel. Best effort;
    // only the stream's ID is logged.
    const dropCreated = async () => {
      try {
        await ctx.runAction(internal.live.providers.mux.client.deleteStream, { muxLiveStreamId: created.liveStreamId });
      } catch {
        console.error(`ensureChannel: could not delete unused Mux live stream ${created.liveStreamId}`);
      }
    };
    let saved: { streamId: Id<"live_streams">; created: boolean };
    try {
      saved = await ctx.runMutation(internal.live.channel.saveChannel, {
        liveStreamId: created.liveStreamId,
        signedPlaybackId: created.signedPlaybackId,
        mirror: created.mirror,
      });
    } catch (error) {
      await dropCreated();
      throw error;
    }
    // A concurrent call saved a channel first: drop the Mux stream this one made.
    if (!saved.created) await dropCreated();
    return { streamId: saved.streamId, rtmpUrl: MUX_RTMP_URL };
  },
});

/**
 * What the Go Live page shows: the RTMP URL, whether the caller has a channel, their open
 * session or else their last broadcast. Never a stream key. Null when signed out.
 */
export const getBroadcastConfig = query({
  args: {},
  handler: async (ctx): Promise<BroadcastConfig | null> => {
    const user = await getCurrentUser(ctx);
    if (user === null) return null;
    const stream = await channelOf(ctx, user._id);
    const open = stream === null ? null : await openSessionOf(ctx, user._id);
    const last = stream === null || open !== null ? null : await lastBroadcastOf(ctx, stream._id);
    return {
      rtmpUrl: MUX_RTMP_URL,
      streamingConfigured: muxApiConfigured(),
      channelExists: stream !== null,
      streamId: stream?._id ?? null,
      ingestPaused: stream?.ingestDisabledAt !== undefined,
      ingestHeld: stream?.ingestDisabledAt !== undefined && stream.ingestHeld === true,
      reopensAt: stream === null ? null : reopensAt(stream),
      activeSession: open === null ? null : await toSessionView(ctx, open),
      lastSession: last === null ? null : await toSessionView(ctx, last),
    };
  },
});

const vStreamTarget = { streamId: v.optional(v.id("live_streams")) };

/**
 * The stream key, fetched from Mux now. `streamId` defaults to the caller's own channel;
 * another creator's needs an admin (`FORBIDDEN` otherwise).
 */
export const getStreamKey = action({
  args: vStreamTarget,
  handler: async (ctx, args): Promise<{ streamKey: string }> => {
    const { muxLiveStreamId } = await ctx.runQuery(internal.live.channel.streamForKeyAccess, args);
    requireMuxApi();
    const streamKey = await ctx.runAction(internal.live.providers.mux.client.getStreamKey, { muxLiveStreamId });
    return { streamKey };
  },
});

/** Rotates the stream key on Mux (the old one stops working) and returns the new one. Owner or admin. */
export const resetStreamKey = action({
  args: vStreamTarget,
  handler: async (ctx, args): Promise<{ streamKey: string }> => {
    const { muxLiveStreamId } = await ctx.runQuery(internal.live.channel.streamForKeyAccess, args);
    requireMuxApi();
    const streamKey = await ctx.runAction(internal.live.providers.mux.client.resetStreamKey, { muxLiveStreamId });
    return { streamKey };
  },
});

function cleanTitle(title: string): string {
  const trimmed = title.trim();
  const problem = sessionTitleProblem(trimmed);
  return problem === null ? trimmed : fail("VALIDATION", problem);
}

/** Trimmed; undefined when empty (no description). */
function cleanDescription(description: string): string | undefined {
  const trimmed = description.trim();
  const problem = sessionDescriptionProblem(trimmed);
  if (problem !== null) return fail("VALIDATION", problem);
  return trimmed === "" ? undefined : trimmed;
}

/** The caller's own ready image, and not their avatar, cover or a post's image (M3). */
async function checkThumbnail(ctx: MutationCtx, ownerId: Id<"users">, assetId: Id<"media_assets">): Promise<void> {
  await requireOwnReadyImage(ctx, ownerId, assetId);
  const problem = await thumbnailImageProblem(ctx, ownerId, assetId);
  if (problem !== null) fail("VALIDATION", problem);
}

async function checkCategory(ctx: MutationCtx, categoryId: Id<"categories">): Promise<void> {
  if (await activeCategory(ctx, categoryId) === null) fail("VALIDATION", "Choose an active category.");
}

/**
 * Prepares the next broadcast on the caller's channel (status `waiting`). `NOT_FOUND`
 * without a channel, `SESSION_ACTIVE` while another session is open. If the last
 * broadcast was ended from the app (ingest disabled), ingest is turned back on.
 */
export const prepareSession = mutation({
  args: {
    title: v.string(),
    description: v.optional(v.string()),
    visibility: vVisibility,
    categoryId: v.optional(v.id("categories")),
    thumbnailAssetId: v.optional(v.id("media_assets")),
  },
  returns: v.object({ sessionId: v.id("live_stream_sessions") }),
  handler: async (ctx, args): Promise<{ sessionId: Id<"live_stream_sessions"> }> => {
    const user = await requireUser(ctx);
    const stream = await channelOf(ctx, user._id);
    if (stream === null) return fail("NOT_FOUND", "Set up your channel first.");
    if ((await openSessionOf(ctx, user._id)) !== null) return fail("SESSION_ACTIVE");
    const title = cleanTitle(args.title);
    const description = args.description === undefined ? undefined : cleanDescription(args.description);
    if (args.categoryId !== undefined) await checkCategory(ctx, args.categoryId);
    if (args.thumbnailAssetId !== undefined) await checkThumbnail(ctx, user._id, args.thumbnailAssetId);

    const now = Date.now();
    const sessionId = await ctx.db.insert("live_stream_sessions", {
      streamId: stream._id,
      creatorId: user._id,
      title,
      ...(description === undefined ? {} : { description }),
      ...(args.categoryId === undefined ? {} : { categoryId: args.categoryId }),
      ...(args.thumbnailAssetId === undefined ? {} : { thumbnailAssetId: args.thumbnailAssetId }),
      status: "waiting",
      visibility: args.visibility,
      listed: false,
      chatMode: "open",
      slowModeSeconds: 0,
      viewerCount: 0,
      peakViewerCount: 0,
      createdAt: now,
      updatedAt: now,
    });
    if (stream.ingestDisabledAt !== undefined) {
      // The fast path: reopen now rather than at the end of the cool-down.
      await ctx.scheduler.runAfter(0, internal.live.channel.reenableIngest, {
        streamId: stream._id,
        disabledAt: stream.ingestDisabledAt,
        attempt: 0,
      });
    }
    return { sessionId };
  },
});

/**
 * Edits an open session's details. An empty `description` clears it; `thumbnailAssetId:
 * null` removes the thumbnail, and a null category clears it. A new visibility also
 * applies to the session's announcement post. Creator only; `VALIDATION` once ended.
 */
export const updateSession = mutation({
  args: {
    sessionId: v.id("live_stream_sessions"),
    title: v.optional(v.string()),
    description: v.optional(v.string()),
    visibility: v.optional(vVisibility),
    categoryId: v.optional(v.union(v.id("categories"), v.null())),
    thumbnailAssetId: v.optional(v.union(v.id("media_assets"), v.null())),
  },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const session = await ctx.db.get("live_stream_sessions", args.sessionId);
    if (session === null) return fail("NOT_FOUND");
    if (session.creatorId !== user._id) return fail("FORBIDDEN");
    if (isFinal(session.status)) return fail("VALIDATION", "This broadcast has ended.");
    if (args.categoryId != null && args.categoryId !== session.categoryId) await checkCategory(ctx, args.categoryId);
    if (args.thumbnailAssetId !== undefined && args.thumbnailAssetId !== null) {
      await checkThumbnail(ctx, user._id, args.thumbnailAssetId);
    }
    await ctx.db.patch("live_stream_sessions", session._id, {
      ...(args.title === undefined ? {} : { title: cleanTitle(args.title) }),
      ...(args.description === undefined ? {} : { description: cleanDescription(args.description) }),
      ...(args.visibility === undefined ? {} : {
        visibility: args.visibility, listed: session.moderationDisposition === undefined && isListed(session.status, args.visibility),
      }),
      ...(args.categoryId === undefined ? {} : { categoryId: args.categoryId ?? undefined }),
      ...(args.thumbnailAssetId === undefined ? {} : { thumbnailAssetId: args.thumbnailAssetId ?? undefined }),
      updatedAt: Date.now(),
    });
    if (args.visibility !== undefined && args.visibility !== session.visibility) {
      await followSessionVisibility(ctx, session._id, args.visibility);
    }
    await refreshSessionCards(ctx, session._id);
    return null;
  },
});

/**
 * Ends a broadcast. Creator or admin; a no-op once ended.
 * - A prepared broadcast that hasn't started (`waiting`) is discarded: no Mux call, so it
 *   also works without Mux credentials.
 * - A broadcasting session is a hard stop: the pause is recorded (and its re-enable
 *   scheduled INGEST_COOLDOWN_MS later), then ingest is disabled on Mux so the encoder is
 *   cut off and can't rejoin, then the session is marked `ended`.
 */
export const endSession = action({
  args: { sessionId: v.id("live_stream_sessions") },
  handler: async (ctx, args): Promise<null> => {
    const session = await ctx.runQuery(internal.live.channel.sessionForEnd, args);
    if (session.final) return null;
    if (!session.broadcasting) {
      const result = await ctx.runMutation(internal.live.channel.markEnded, { sessionId: args.sessionId, onlyIfWaiting: true });
      if (result !== "broadcasting") return null;
      // The encoder connected while we were discarding: end it as a broadcast.
    }
    if (!muxApiConfigured()) return fail("VALIDATION", STREAMING_NOT_CONFIGURED);
    await ctx.runMutation(internal.live.channel.pauseIngest, { sessionId: args.sessionId });
    await ctx.runAction(internal.live.providers.mux.client.setStreamEnabled, {
      muxLiveStreamId: session.muxLiveStreamId,
      enabled: false,
    });
    await ctx.runMutation(internal.live.channel.markEnded, { sessionId: args.sessionId, onlyIfWaiting: false });
    return null;
  },
});

// ---------------------------------------------------------------------------------------
// Watching (Task 15). Who may watch: live/access.ts. What they get: live/viewer.ts.

/**
 * The viewer page's subscription. Granted: the session, the creator's card, and how to
 * play it (a public playback ID, or `signed`: ask getPlaybackToken). Denied
 * (`followers_only`, `banned`): the creator's card only. Null for a missing session and,
 * indistinguishably, for a block either way, a private session (anyone but the creator)
 * or one that never went live. Reactive: an unfollow, a ban or a visibility change flips
 * it, and the page removes the player.
 */
export const getForViewer = query({
  args: { sessionId: v.id("live_stream_sessions") },
  handler: async (ctx, args): Promise<ViewerResult> => {
    const viewer = await getCurrentUser(ctx);
    return await viewerResult(ctx, viewer, await ctx.db.get("live_stream_sessions", args.sessionId));
  },
});

/**
 * The only way to play anything (playback is signed-only, Task 15 review C1): access is
 * checked again (as for getForViewer, signed out included), then the signed playback ID
 * and its playback, thumbnail and storyboard tokens. Live tokens last an hour; a replay's
 * last its length plus an hour, capped at 12 (`playbackTokenSeconds`). Tokens are never
 * stored or logged. `VALIDATION` "Private playback isn't set up yet" without signing keys.
 */
export const getPlaybackToken = action({
  args: { sessionId: v.id("live_stream_sessions") },
  handler: async (ctx, args): Promise<PlaybackTokens> => {
    const { playbackId, expiresInSeconds } = await ctx.runQuery(internal.live.viewer.playbackTarget, args);
    requireMuxSigning();
    const expiresAt = Date.now() + expiresInSeconds * 1000;
    const tokens = await ctx.runAction(internal.live.providers.mux.client.createPlaybackTokens, { playbackId, expiresInSeconds });
    return { playbackId, tokens, expiresAt };
  },
});

export const getReplayDownload = action({
  args: { sessionId: v.id("live_stream_sessions") },
  returns: vVideoDownload,
  handler: async (ctx, args): Promise<VideoDownload> => {
    const { playbackId, assetId, expiresInSeconds, title } = await ctx.runQuery(internal.live.viewer.playbackTarget, args);
    if (assetId === null) return fail("VALIDATION", "This replay isn't available to download.");
    return await ctx.runAction(internal.live.providers.mux.client.getVideoDownload, {
      playbackId, assetId, expiresInSeconds, title,
    });
  },
});

/**
 * What's live now (/live): public sessions on air, most watched first (`by_listed_and_viewers`).
 * Sessions whose creator the caller can't see (a block, a private account they don't
 * follow, a ban) are left out, so a page can come back shorter than asked. Public.
 */
export const listLive = query({
  args: { categoryId: v.optional(v.id("categories")), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(vLiveCard),
  handler: async (ctx, args): Promise<PaginationResult<LiveCard>> => {
    const viewer = await getCurrentUser(ctx);
    const access = authorAccessCache(ctx, viewer?._id ?? null);
    const now = Date.now();
    const sessions = ctx.db.query("live_stream_sessions");
    const { categoryId } = args;
    const listed = categoryId === undefined
      ? sessions.withIndex("by_listed_and_viewers", (q) => q.eq("listed", true))
      : sessions.withIndex("by_category_and_listed_and_viewers", (q) => q.eq("categoryId", categoryId).eq("listed", true));
    const result = await listed.order("desc").paginate(args.paginationOpts);
    const cards = await Promise.all(
      result.page.map(async (session) =>
        liveCardFor(ctx, viewer, session, await sessionAccess(ctx, viewer, session, { access: await access(session.creatorId), now })),
      ),
    );
    return { ...result, page: cards.filter((card) => card !== null) };
  },
});

/**
 * `userId`'s broadcast on air now (live or reconnecting), if the caller may watch it, else
 * null: the profile's Live badge and Streaming tab. Public.
 */
export const liveNow = query({
  args: { userId: v.id("users") },
  handler: async (ctx, args): Promise<LiveNow | null> => {
    const viewer = await getCurrentUser(ctx);
    const open = await openSessionOf(ctx, args.userId);
    if (open === null || !isOnAir(open.status)) return null;
    const access = await sessionAccess(ctx, viewer, open);
    return access.kind === "granted" ? await liveNowView(ctx, open) : null;
  },
});

/**
 * `userId`'s finished broadcasts with a ready replay that the caller may watch, newest
 * first (the profile's Streaming tab). A page can come back shorter than asked. Public.
 */
export const listReplays = query({
  args: { userId: v.id("users"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args): Promise<PaginationResult<ReplayCard>> => {
    const viewer = await getCurrentUser(ctx);
    const access = authorAccessCache(ctx, viewer?._id ?? null);
    const creatorAccess = await access(args.userId);
    if (!creatorAccess.canViewContent && viewer?.role !== "admin") {
      return { page: [], isDone: true, continueCursor: args.paginationOpts.cursor ?? "" };
    }
    const now = Date.now();
    const result = await ctx.db
      .query("live_stream_sessions")
      .withIndex("by_creator_and_status", (q) => q.eq("creatorId", args.userId).eq("status", "ended"))
      .order("desc")
      .paginate(args.paginationOpts);
    const cards = await Promise.all(
      result.page.map(async (session) => {
        if (session.replayStatus !== "ready") return null;
        const verdict = await sessionAccess(ctx, viewer, session, { access: creatorAccess, now });
        return verdict.kind === "granted" ? await replayCardOf(ctx, session) : null;
      }),
    );
    return { ...result, page: cards.filter((card) => card !== null) };
  },
});

// ---------------------------------------------------------------------------------------
// Viewers (Task 18). Presence and the count: live/presence.ts.

const vViewerBeat = {
  sessionId: v.id("live_stream_sessions"),
  /** The tab's random token (src/lib/live/heartbeat.ts, kept in sessionStorage). */
  sessionToken: v.string(),
};

function checkTabToken(token: string): void {
  if (!isTabToken(token)) fail("VALIDATION", "Invalid viewer token.");
}

/**
 * "This tab is watching": every HEARTBEAT_INTERVAL_MS while the watch page is open.
 * Access is checked again each time, as for getForViewer: hidden (missing, private, a
 * block, never went live) → NOT_FOUND; followers only → FORBIDDEN; banned → BANNED; a
 * finished broadcast → FORBIDDEN. Signed in, you count once however many tabs; signed
 * out, each tab counts. The creator and admins aren't counted. Returns nothing.
 */
export const heartbeat = mutation({
  args: vViewerBeat,
  handler: async (ctx, args): Promise<null> => {
    checkTabToken(args.sessionToken);
    const viewer = await getCurrentUser(ctx);
    const session = await ctx.db.get("live_stream_sessions", args.sessionId);
    if (session === null) return fail("NOT_FOUND");
    const access = await sessionAccess(ctx, viewer, session);
    if (access.kind === "hidden") return fail("NOT_FOUND");
    if (access.kind === "denied") return access.reason === "banned" ? fail("BANNED") : fail("FORBIDDEN");
    if (isFinal(session.status)) return fail("FORBIDDEN", "This broadcast has ended.");
    // Neither the creator nor an admin counts as a viewer.
    if (access.isCreator || viewer?.role === "admin") return null;
    await viewerPresence.join(ctx, session._id, viewerKeyOf(viewer, args.sessionToken), args.sessionToken);
    return null;
  },
});

/**
 * "This tab stopped watching" (the page closed or the tab hid), best effort: a tab that
 * never says so drops out after PRESENCE_TIMEOUT_MS. It always answers null, and does
 * nothing for a missing or finished broadcast (whose room is already cleared), one the
 * caller may not watch, or a tab that isn't in the room.
 */
export const leave = mutation({
  args: vViewerBeat,
  handler: async (ctx, args): Promise<null> => {
    checkTabToken(args.sessionToken);
    const viewer = await getCurrentUser(ctx);
    const session = await ctx.db.get("live_stream_sessions", args.sessionId);
    if (session === null || isFinal(session.status) || viewer?._id === session.creatorId || viewer?.role === "admin") return null;
    // Only someone who may watch it can have joined: anyone else gets the same silent null.
    if ((await sessionAccess(ctx, viewer, session)).kind !== "granted") return null;
    await viewerPresence.leave(ctx, session._id, viewerKeyOf(viewer, args.sessionToken), args.sessionToken);
    return null;
  },
});

// ---------------------------------------------------------------------------------------
// Moderators (Task 19). Who may moderate what: moderation/channel.ts.

const vModeratorTarget = {
  userId: v.id("users"),
  /** The channel; defaults to the caller's own. Another creator's needs an admin. */
  creatorId: v.optional(v.id("users")),
};

/** The channel a moderator change is for: the caller's own, or any for an admin (`FORBIDDEN` otherwise). */
async function managedChannel(ctx: MutationCtx, creatorId: Id<"users"> | undefined): Promise<{ userId: Id<"users">; creatorId: Id<"users"> }> {
  const user = await requireUser(ctx);
  const id = creatorId ?? user._id;
  if (id !== user._id && user.role !== "admin") return fail("FORBIDDEN");
  await requireCreator(ctx, id);
  return { userId: user._id, creatorId: id };
}

/**
 * Makes `userId` a moderator of the caller's channel (an admin may name another
 * `creatorId`). Creator or admin only; moderators can't add more. You can't add
 * yourself (`VALIDATION`); an account that is missing, deleted, suspended, has no
 * username, or is in a block either way with the creator is `NOT_FOUND`; a banned one
 * must be unbanned first (`VALIDATION`). At most MODERATORS_MAX. Adding someone already
 * a moderator changes nothing.
 */
export const addModerator = mutation({
  args: vModeratorTarget,
  handler: async (ctx, args): Promise<null> => {
    const { userId, creatorId } = await managedChannel(ctx, args.creatorId);
    if (args.userId === creatorId) return fail("VALIDATION", "You can't add yourself.");
    const [target, profile] = await Promise.all([ctx.db.get("users", args.userId), profileForUser(ctx, args.userId)]);
    if (target === null || target.status !== "active" || profile === null || (await isBlockedEither(ctx, creatorId, target._id))) {
      return fail("NOT_FOUND");
    }
    if (await isListedModerator(ctx, creatorId, target._id)) return null;
    const now = Date.now();
    if (await isChannelBanned(ctx, creatorId, target._id, now)) {
      return fail("VALIDATION", "Unban them before making them a moderator.");
    }
    const current = await ctx.db
      .query("live_stream_moderators")
      .withIndex("by_creator", (q) => q.eq("creatorId", creatorId))
      .take(MODERATORS_MAX);
    if (current.length >= MODERATORS_MAX) return fail("VALIDATION", `You can have up to ${MODERATORS_MAX} moderators.`);
    await ctx.db.insert("live_stream_moderators", { creatorId, userId: target._id, createdAt: now });
    await logAction(ctx, { moderatorId: userId, action: "add_moderator", creatorId, targetUserId: target._id, targetType: "user", targetId: target._id });
    return null;
  },
});

/** Takes `userId`'s moderator role in the caller's channel (or `creatorId`'s, for an admin). A no-op when they don't have it. */
export const removeModerator = mutation({
  args: vModeratorTarget,
  handler: async (ctx, args): Promise<null> => {
    const { userId, creatorId } = await managedChannel(ctx, args.creatorId);
    const row = await ctx.db
      .query("live_stream_moderators")
      .withIndex("by_creator_and_user", (q) => q.eq("creatorId", creatorId).eq("userId", args.userId))
      .first();
    if (row === null) return null;
    await ctx.db.delete("live_stream_moderators", row._id);
    await logAction(ctx, { moderatorId: userId, action: "remove_moderator", creatorId, targetUserId: args.userId, targetType: "user", targetId: args.userId });
    return null;
  },
});
