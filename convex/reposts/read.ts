import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/** `userId`'s repost of `originalId`, or null: one indexed lookup (there is at most one). */
export async function repostOf(ctx: QueryCtx, userId: Id<"users">, originalId: Id<"posts">): Promise<Doc<"posts"> | null> {
  return await ctx.db
    .query("posts")
    .withIndex("by_author_and_repost_of", (q) => q.eq("authorId", userId).eq("repostOfId", originalId))
    .first();
}
