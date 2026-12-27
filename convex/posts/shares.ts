// Sharing an "Only you" post with chosen people (postShares.ts): one `post_shares` row per
// post and person. A row is only an invitation; whether it counts now is decided by
// lib/visibility.ts#isSharedWith, every time the post is opened.
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "../_generated/server";
import { SHARE_PEOPLE_MAX } from "./shareLimits";

/** Rows an ended follow deletes in its own mutation, each way; more continue in a scheduled batch. */
const END_BATCH = 100;

/** The post's rows (never more than SHARE_PEOPLE_MAX: postShares.share checks). */
export async function sharesOf(ctx: QueryCtx, postId: Id<"posts">): Promise<Doc<"post_shares">[]> {
  return await ctx.db
    .query("post_shares")
    .withIndex("by_post_and_user", (q) => q.eq("postId", postId))
    .take(SHARE_PEOPLE_MAX);
}

export async function shareOf(ctx: QueryCtx, postId: Id<"posts">, userId: Id<"users">): Promise<Doc<"post_shares"> | null> {
  return await ctx.db
    .query("post_shares")
    .withIndex("by_post_and_user", (q) => q.eq("postId", postId).eq("userId", userId))
    .unique();
}

/** Takes everyone off the post's list: it was deleted, or its audience is no longer "Only you". */
export async function clearShares(ctx: MutationCtx, postId: Id<"posts">): Promise<void> {
  for (const row of await sharesOf(ctx, postId)) await ctx.db.delete("post_shares", row._id);
}

/** Deletes a batch of what `ownerId` shared with `userId` before `before`. Returns whether more may be left. */
async function endBatch(ctx: MutationCtx, ownerId: Id<"users">, userId: Id<"users">, before: number): Promise<boolean> {
  const rows = await ctx.db
    .query("post_shares")
    .withIndex("by_owner_and_user", (q) => q.eq("ownerId", ownerId).eq("userId", userId).lte("_creationTime", before))
    .take(END_BATCH);
  for (const row of rows) await ctx.db.delete("post_shares", row._id);
  return rows.length === END_BATCH;
}

async function endShares(ctx: MutationCtx, a: Id<"users">, b: Id<"users">, before: number): Promise<void> {
  const more = [await endBatch(ctx, a, b, before), await endBatch(ctx, b, a, before)];
  if (more.includes(true)) await ctx.scheduler.runAfter(0, internal.posts.shares.endMore, { a, b, before });
}

/**
 * Call when a follow between two people ends: what either shared with the other goes.
 * `isSharedWith` has already stopped counting the rows; this clears them.
 */
export async function endSharesBetween(ctx: MutationCtx, a: Id<"users">, b: Id<"users">): Promise<void> {
  await endShares(ctx, a, b, Date.now());
}

export const endMore = internalMutation({
  args: { a: v.id("users"), b: v.id("users"), before: v.number() },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    await endShares(ctx, args.a, args.b, args.before);
    return null;
  },
});
