import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/** `userId`'s reaction to `postId`, or null: one indexed lookup. */
export async function reactionOf(ctx: QueryCtx, postId: Id<"posts">, userId: Id<"users">): Promise<Doc<"reactions"> | null> {
  return await ctx.db
    .query("reactions")
    .withIndex("by_post_and_user", (q) => q.eq("postId", postId).eq("userId", userId))
    .unique();
}
