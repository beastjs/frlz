import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/** `userId`'s bookmark of `postId`, or null: one indexed lookup. */
export async function bookmarkOf(ctx: QueryCtx, userId: Id<"users">, postId: Id<"posts">): Promise<Doc<"bookmarks"> | null> {
  return await ctx.db
    .query("bookmarks")
    .withIndex("by_user_and_post", (q) => q.eq("userId", userId).eq("postId", postId))
    .unique();
}
