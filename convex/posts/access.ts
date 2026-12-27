// Acting on someone's post (reacting, saving, commenting, reposting):
// allowed only on a post the caller may see.
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { fail } from "../lib/errors";
import { canViewPost } from "../lib/visibility";

/** Direct staff review of an existing post uses Convex's active admin role. */
export async function canReadPost(ctx: QueryCtx, viewer: Doc<"users"> | null, post: Doc<"posts">): Promise<boolean> {
  if (viewer?.role === "admin" && viewer.status === "active" && post.status === "published" && post.deletedAt === undefined) return true;
  return await canViewPost(ctx, viewer?._id ?? null, post);
}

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

/**
 * The post an action on `postId` lands on: the post itself, or for a repost its original
 * (reacting to, saving or commenting on a repost card acts on the original). NOT_FOUND
 * when either is hidden from `viewerId`, as `requireVisiblePost`.
 */
export async function requireVisibleTarget(ctx: QueryCtx, viewerId: Id<"users">, postId: Id<"posts">): Promise<Doc<"posts">> {
  const post = await requireVisiblePost(ctx, viewerId, postId);
  if (post.repostOfId === undefined) return post;
  return await requireVisiblePost(ctx, viewerId, post.repostOfId);
}

/**
 * The caller's own post, live (not deleted or removed), for changing it. Someone else's
 * post is `FORBIDDEN` when the caller can see it, and `NOT_FOUND` when they can't (so
 * a hidden post's existence doesn't leak).
 */
export async function requireOwnLivePost(ctx: QueryCtx, user: Doc<"users">, postId: Id<"posts">): Promise<Doc<"posts">> {
  const post = await ctx.db.get("posts", postId);
  if (post === null || post.deletedAt !== undefined || post.status === "removed") return fail("NOT_FOUND");
  if (post.authorId !== user._id) return fail((await canViewPost(ctx, user._id, post)) ? "FORBIDDEN" : "NOT_FOUND");
  return post;
}
