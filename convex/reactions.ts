// Post reactions: one per user per post, of the six ReactionTypes. Counts live on
// Sharded Counters (reactions/counters.ts): the total and the type change together, in
// the mutation that changes the row. Reacting needs `canViewPost`; a post you may not
// see is NOT_FOUND to write and null to read, so nobody learns it exists or that they
// were blocked. Reactions become Task 20's `like` notification (pre-flight M16).
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getCurrentUser, requireUser } from "./lib/auth";
import { type ReactionType, vReactionType } from "./lib/validators";
import { canViewPost } from "./lib/visibility";
import { requireVisibleTarget } from "./posts/access";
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
 * post you may not see.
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
