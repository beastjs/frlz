import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { internalQuery } from "../_generated/server";
import { requireSignedIn } from "../lib/auth";
import { fail } from "../lib/errors";
import { countLiveReactions } from "../reactions/liveCounters";
import { type SessionSource, vActivity, vSessionSource } from "./model";

function sourceOf(session: Doc<"live_stream_sessions">): SessionSource {
  return {
    sessionId: session._id,
    title: session.title,
    startedAt: session.startedAt ?? null,
    endedAt: session.endedAt ?? null,
    peakViewers: session.peakViewerCount,
  };
}

export const ownSession = internalQuery({
  args: { sessionId: v.id("live_stream_sessions") },
  returns: vSessionSource,
  handler: async (ctx, { sessionId }) => {
    const creator = await requireSignedIn(ctx);
    const session = await ctx.db.get("live_stream_sessions", sessionId);
    if (session === null || session.creatorId !== creator._id) return fail("NOT_FOUND");
    return sourceOf(session);
  },
});

export const completedSessions = internalQuery({
  args: { since: v.number(), until: v.number(), paginationOpts: paginationOptsValidator },
  returns: v.object({
    sessions: v.array(vSessionSource),
    cursor: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, { since, until, paginationOpts }) => {
    const creator = await requireSignedIn(ctx);
    const result = await ctx.db.query("live_stream_sessions").withIndex("by_creator_and_status_and_ended", (q) =>
      q.eq("creatorId", creator._id).eq("status", "ended").gte("endedAt", since).lte("endedAt", until),
    ).order("desc").paginate(paginationOpts);
    return {
      sessions: result.page.filter((session) => session.startedAt !== undefined).map(sourceOf),
      cursor: result.isDone ? null : result.continueCursor,
    };
  },
});

export const activityPage = internalQuery({
  args: {
    sessionId: v.id("live_stream_sessions"), kind: vActivity, start: v.number(), end: v.number(),
    paginationOpts: paginationOptsValidator,
  },
  returns: v.object({ count: v.number(), cursor: v.union(v.string(), v.null()) }),
  handler: async (ctx, { sessionId, kind, start, end, paginationOpts }) => {
    const creator = await requireSignedIn(ctx);
    const session = await ctx.db.get("live_stream_sessions", sessionId);
    if (session === null || session.creatorId !== creator._id) return fail("NOT_FOUND");
    if (kind === "reactions" && session.legacyLiveReactions === undefined) {
      return { count: await countLiveReactions(ctx, sessionId), cursor: null };
    }
    const rows = kind === "chat"
      ? ctx.db.query("live_stream_chat_messages").withIndex("by_session_and_created", (q) =>
        q.eq("sessionId", sessionId).gte("createdAt", start).lt("createdAt", end))
      : kind === "reactions"
        ? ctx.db.query("live_reaction_events").withIndex("by_session_and_created", (q) =>
          q.eq("sessionId", sessionId).gte("createdAt", start).lt("createdAt", end))
        : ctx.db.query("follows").withIndex("by_following_and_created", (q) =>
          q.eq("followingId", creator._id).gte("createdAt", start).lt("createdAt", end));
    const result = await rows.paginate(paginationOpts);
    const historical = kind === "reactions" && paginationOpts.cursor === null ? session.legacyLiveReactions ?? 0 : 0;
    return { count: historical + result.page.length, cursor: result.isDone ? null : result.continueCursor };
  },
});
