// Telling a creator's followers they went live (`live_started`). onLiveStarted
// (live/hooks.ts) enqueues `liveStarted` once per session, from the webhook processor's
// mutation; nothing here runs in the webhook HTTP action. Every job is on notifyPool and
// safe to run twice: `notify` writes a session's live_started at most once per follower.
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { internalMutation } from "../_generated/server";
import { isFollowing } from "../lib/visibility";
import { isFinal } from "../live/status";
import { notify } from "./notify";
import { notifyPool } from "./pool";

/** Follows read per `liveStarted` job; a bigger audience queues the next page. */
export const LIVE_BATCH = 500;
/** Followers told per `deliverLive` job: each check reads ~20 documents. */
export const DELIVER_CHUNK = 100;

/** Only `public` and `followers` broadcasts are announced; a private one tells nobody. */
export function announcesLive(session: Pick<Doc<"live_stream_sessions">, "visibility">): boolean {
  return session.visibility === "public" || session.visibility === "followers";
}

/** Whether `session` should still be announced: announced at all, went live, not over. */
function stillAnnounced(session: Doc<"live_stream_sessions"> | null): session is Doc<"live_stream_sessions"> {
  return session !== null && announcesLive(session) && session.startedAt !== undefined && !isFinal(session.status);
}

/**
 * One page of the creator's followers (LIVE_BATCH), handed to `deliverLive` in chunks;
 * queues the next page until the list is done. Reads the session again on every page, so
 * a broadcast made private or ended meanwhile stops going out.
 */
export const liveStarted = internalMutation({
  args: { sessionId: v.id("live_stream_sessions"), cursor: v.optional(v.string()) },
  handler: async (ctx, args): Promise<null> => {
    const session = await ctx.db.get("live_stream_sessions", args.sessionId);
    if (!stillAnnounced(session)) return null;
    const page = await ctx.db
      .query("follows")
      .withIndex("by_following", (q) => q.eq("followingId", session.creatorId))
      .paginate({ numItems: LIVE_BATCH, cursor: args.cursor ?? null });
    const userIds = page.page.map((row) => row.followerId);
    for (let start = 0; start < userIds.length; start += DELIVER_CHUNK) {
      await notifyPool.enqueueMutation(ctx, internal.notifications.fanout.deliverLive, {
        sessionId: session._id,
        userIds: userIds.slice(start, start + DELIVER_CHUNK),
      });
    }
    if (!page.isDone) {
      await notifyPool.enqueueMutation(ctx, internal.notifications.fanout.liveStarted, {
        sessionId: session._id,
        cursor: page.continueCursor,
      });
    }
    return null;
  },
});

/**
 * Tells each of `userIds` that still follows the creator. `notify` applies the usual
 * rules, `sessionAccess` among them: a follower banned from the channel, or one who
 * can't watch, is skipped.
 */
export const deliverLive = internalMutation({
  args: { sessionId: v.id("live_stream_sessions"), userIds: v.array(v.id("users")) },
  handler: async (ctx, args): Promise<null> => {
    const session = await ctx.db.get("live_stream_sessions", args.sessionId);
    if (!stillAnnounced(session)) return null;
    for (const userId of args.userIds) {
      if (!(await isFollowing(ctx, userId, session.creatorId))) continue;
      await notify(ctx, { userId, type: "live_started", actorId: session.creatorId, sessionId: session._id });
    }
    return null;
  },
});
