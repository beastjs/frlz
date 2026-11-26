// Acting on someone's post (reacting, saving it, and later commenting and reposting):
// allowed only on a post the caller may see.
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { fail } from "../lib/errors";
import { canViewPost } from "../lib/visibility";

/**
 * The post, when `viewerId` may see it (`canViewPost`). Otherwise `NOT_FOUND`, however
 * it is hidden (missing, deleted, removed, private, followers-only, a private account,
 * a block either way), so acting on a post never tells you it exists or that you were
 * blocked.
 */
export async function requireVisiblePost(ctx: QueryCtx, viewerId: Id<"users">, postId: Id<"posts">): Promise<Doc<"posts">> {
  const post = await ctx.db.get("posts", postId);
  if (post === null || !(await canViewPost(ctx, viewerId, post))) return fail("NOT_FOUND");
  return post;
}
