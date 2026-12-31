// Post reactions: one per user per post, of the six ReactionTypes. Counts live on
// Sharded Counters (reactions/counters.ts): the total and the type change together, in
// the mutation that changes the row. Reacting needs `canViewPost`; a post you may not
// see is NOT_FOUND to write and null to read, so nobody learns it exists or that they
// were blocked. A first reaction of any type tells the author (`like`, pre-flight M16).
//
// Live reactions (Task 18) are separate: taps on a broadcast with no rows, only totals
// (sendLive, liveTotals, at the end of this file).
import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getCurrentUser, requireSignedIn, requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { enforceRateLimit } from "./lib/rateLimits";
import { type LiveReactionType, type ReactionType, vReactionType } from "./lib/validators";
import { sessionAccess, timedOutUntil } from "./live/access";
import { TIMED_OUT } from "./chat/rules";
import { isOnAir } from "./live/status";
import { countLiveReactions, liveReactionCounter, liveReactionKey, liveReactionTotals } from "./reactions/liveCounters";
import { isLiveReactionType } from "./reactions/liveRules";
import { authorAccessCache, canViewPost, canViewPostWith, isSharedWith } from "./lib/visibility";
import { notify } from "./notifications/notify";
import { requireVisibleTarget } from "./posts/access";
import type { PostView } from "./posts/types";
import { toPostView } from "./posts/view";
import { reactionCounter, reactionCountsByType, reactionTotal, reactionTotalKey, reactionTypeKey } from "./reactions/counters";
import { reactionOf } from "./reactions/read";

/** A post's reactions as one viewer sees them. */
export type ReactionSummary = {
  total: number;
  byType: Record<ReactionType, number>;
  /** The viewer's own reaction; absent when they have none or are signed out. */
  viewerReaction?: ReactionType;
};

/**
 * Reacts to a post with `type`, replacing your earlier reaction if you had one (you
 * have at most one per post). The same type again changes nothing. NOT_FOUND for a
 * post you may not see. Your first reaction tells the post's author (`like`; reacting
 * again within a week, after clearing, doesn't).
 */
export const set = mutation({
  args: { postId: v.id("posts"), type: vReactionType },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const post = await requireVisibleTarget(ctx, user._id, args.postId);
    const existing = await reactionOf(ctx, post._id, user._id);
    if (existing === null) {
      await ctx.db.insert("reactions", { postId: post._id, userId: user._id, type: args.type, createdAt: Date.now() });
      await reactionCounter.inc(ctx, reactionTotalKey(post._id));
      await reactionCounter.inc(ctx, reactionTypeKey(post._id, args.type));
      await notify(ctx, { userId: post.authorId, type: "like", actorId: user._id, postId: post._id });
      return null;
    }
    if (existing.type === args.type) return null;
    await ctx.db.patch("reactions", existing._id, { type: args.type });
    await reactionCounter.dec(ctx, reactionTypeKey(post._id, existing.type));
    await reactionCounter.inc(ctx, reactionTypeKey(post._id, args.type));
    return null;
  },
});

/** Takes your reaction off a post; harmless when you have none. NOT_FOUND for a post you may not see. */
export const clear = mutation({
  args: { postId: v.id("posts") },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const post = await requireVisibleTarget(ctx, user._id, args.postId);
    const existing = await reactionOf(ctx, post._id, user._id);
    if (existing === null) return null;
    await ctx.db.delete("reactions", existing._id);
    await reactionCounter.dec(ctx, reactionTotalKey(post._id));
    await reactionCounter.dec(ctx, reactionTypeKey(post._id, existing.type));
    return null;
  },
});

/**
 * A post's reactions: the total, how many of each type, and your own. Null when the
 * post doesn't exist or you may not see it. Public: signed out, there is no `viewerReaction`.
 */
export const summary = query({
  args: { postId: v.id("posts") },
  handler: async (ctx, args): Promise<ReactionSummary | null> => {
    const viewer = await getCurrentUser(ctx);
    const viewerId = viewer?._id ?? null;
    const post = await ctx.db.get("posts", args.postId);
    if (post === null || !(await canViewPost(ctx, viewerId, post))) return null;
    const [total, byType, own] = await Promise.all([
      reactionTotal(ctx, post._id),
      reactionCountsByType(ctx, post._id),
      viewerId === null ? null : reactionOf(ctx, post._id, viewerId),
    ]);
    return own === null ? { total, byType } : { total, byType, viewerReaction: own.type };
  },
});

/**
 * Your own liked/reacted-to posts in the order you first reacted to them, newest first.
 * Every reaction type counts here. A reaction confers no access: check current post
 * visibility on each read, just as bookmarks do. Clearing a reaction removes the post.
 */
export const listLikedPosts = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args): Promise<PaginationResult<PostView>> => {
    const user = await requireSignedIn(ctx);
    const viewerId = user._id;
    const result = await ctx.db
      .query("reactions")
      .withIndex("by_user_and_created", (q) => q.eq("userId", viewerId))
      .order("desc")
      .paginate(args.paginationOpts);
    const access = authorAccessCache(ctx, viewerId);
    const views = await Promise.all(
      result.page.map(async (reaction): Promise<PostView | null> => {
        const post = await ctx.db.get("posts", reaction.postId);
        if (post === null) return null;
        if (!canViewPostWith(await access(post.authorId), viewerId, post) && !(await isSharedWith(ctx, viewerId, post))) return null;
        return await toPostView(ctx, post, viewerId);
      }),
    );
    return { ...result, page: views.filter((view) => view !== null) };
  },
});

// ---------------------------------------------------------------------------------------
// Live reactions: viewers see changes in sharded totals. Analytics uses anonymous event times.

/**
 * Taps a reaction on a broadcast. Signed in only. Checked in this order:
 * 1. the reaction is one of LIVE_REACTION_TYPES → else VALIDATION;
 * 2. watch access (sessionAccess): hidden (missing, private, a block, never went live) →
 *    NOT_FOUND; followers only → FORBIDDEN; banned → BANNED; then a timeout in this
 *    broadcast (Task 19) → BANNED "You're timed out" with `retryAfter`;
 * 3. the broadcast is on air (live or reconnecting) → else FORBIDDEN "Reactions are closed";
 * 4. the `liveReaction` bucket, 5 a second per user → RATE_LIMITED with `retryAfter`.
 */
export const sendLive = mutation({
  args: { sessionId: v.id("live_stream_sessions"), reaction: v.string() },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    if (!isLiveReactionType(args.reaction)) return fail("VALIDATION", "Unknown reaction.");
    const reaction: LiveReactionType = args.reaction;
    const session = await ctx.db.get("live_stream_sessions", args.sessionId);
    if (session === null) return fail("NOT_FOUND");
    const access = await sessionAccess(ctx, user, session);
    if (access.kind === "hidden") return fail("NOT_FOUND");
    if (access.kind === "denied") return access.reason === "banned" ? fail("BANNED") : fail("FORBIDDEN");
    const now = Date.now();
    const until = await timedOutUntil(ctx, session, user._id, now);
    if (until !== null) return fail("BANNED", TIMED_OUT, { retryAfter: until - now });
    if (!isOnAir(session.status)) return fail("FORBIDDEN", "Reactions are closed");
    await enforceRateLimit(ctx, "liveReaction", user._id);
    if (session.legacyLiveReactions === undefined) {
      await ctx.db.patch("live_stream_sessions", session._id, { legacyLiveReactions: await countLiveReactions(ctx, session._id) });
    }
    await ctx.db.insert("live_reaction_events", { sessionId: session._id, createdAt: now });
    await liveReactionCounter.inc(ctx, liveReactionKey(session._id, reaction));
    return null;
  },
});

/**
 * How many of each live reaction a broadcast has had, for anyone who may watch it
 * (signed out included, ended broadcasts included). Null without watch access, however
 * it is denied, exactly like a missing session. Public.
 */
export const liveTotals = query({
  args: { sessionId: v.id("live_stream_sessions") },
  handler: async (ctx, args): Promise<Record<LiveReactionType, number> | null> => {
    const viewer = await getCurrentUser(ctx);
    const session = await ctx.db.get("live_stream_sessions", args.sessionId);
    if (session === null) return null;
    const access = await sessionAccess(ctx, viewer, session);
    if (access.kind !== "granted") return null;
    return await liveReactionTotals(ctx, session._id);
  },
});
