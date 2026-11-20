import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { removeFollow, removeFollowRequest } from "./graph/follows";
import { profileCard, requireOtherUser } from "./graph/people";
import { requireUser } from "./lib/auth";
import type { ProfileView } from "./profiles/types";

async function blockRow(ctx: QueryCtx, blockerId: Id<"users">, blockedId: Id<"users">) {
  return await ctx.db
    .query("blocks")
    .withIndex("by_pair", (q) => q.eq("blockerId", blockerId).eq("blockedId", blockedId))
    .unique();
}

/**
 * Blocks `userId`: from now on neither of you sees the other (`lib/visibility`). Also
 * ends any follow and pending follow request between you, both ways; unblocking does
 * not bring them back. Blocking yourself is `VALIDATION`; blocking twice is harmless.
 */
export const block = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const target = await requireOtherUser(ctx, user, args.userId);
    if ((await blockRow(ctx, user._id, target._id)) === null) {
      await ctx.db.insert("blocks", { blockerId: user._id, blockedId: target._id });
    }
    await removeFollow(ctx, user._id, target._id);
    await removeFollow(ctx, target._id, user._id);
    await removeFollowRequest(ctx, user._id, target._id);
    await removeFollowRequest(ctx, target._id, user._id);
    return null;
  },
});

/** Lifts your block on `userId`, if there is one. Follows stay ended. */
export const unblock = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const row = await blockRow(ctx, user._id, args.userId);
    if (row !== null) await ctx.db.delete("blocks", row._id);
    return null;
  },
});

/** The accounts you have blocked, newest first, as profile cards. */
export const list = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args): Promise<PaginationResult<ProfileView>> => {
    const user = await requireUser(ctx);
    const result = await ctx.db
      .query("blocks")
      .withIndex("by_blocker", (q) => q.eq("blockerId", user._id))
      .order("desc")
      .paginate(args.paginationOpts);
    const cards = await Promise.all(result.page.map((row) => profileCard(ctx, row.blockedId, user._id)));
    return { ...result, page: cards.filter((card) => card !== null) };
  },
});
