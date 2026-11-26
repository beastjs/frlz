// Who sees which comment, and the CommentView every comment query returns. A comment is
// shown only on a post the viewer may see (the caller checks `canViewPost` first), and
// never when its author and the viewer are blocked either way, or the viewer muted its
// author. These read the same as a missing comment, so a block is never revealed.
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { fail } from "../lib/errors";
import { isBlockedEither, isMuted } from "../lib/visibility";
import { profileCard } from "../graph/people";
import { requireVisiblePost } from "../posts/access";
import { commentLikeCount, commentReplyCount } from "./counters";
import type { CommentView } from "./types";

/**
 * For one viewer (null when signed out), whether a comment author's comments are hidden
 * from them: blocked either way, or muted. Memoised per author for one function call.
 */
export function hiddenAuthors(ctx: QueryCtx, viewerId: Id<"users"> | null): (authorId: Id<"users">) => Promise<boolean> {
  const cache = new Map<Id<"users">, Promise<boolean>>();
  return (authorId) => {
    let hidden = cache.get(authorId);
    if (hidden === undefined) {
      hidden =
        viewerId === null || viewerId === authorId
          ? Promise.resolve(false)
          : Promise.all([isBlockedEither(ctx, viewerId, authorId), isMuted(ctx, viewerId, authorId)]).then(([blocked, muted]) => blocked || muted);
      cache.set(authorId, hidden);
    }
    return hidden;
  };
}

export async function likeOf(ctx: QueryCtx, commentId: Id<"comments">, userId: Id<"users">): Promise<Doc<"comment_likes"> | null> {
  return await ctx.db
    .query("comment_likes")
    .withIndex("by_comment_and_user", (q) => q.eq("commentId", commentId).eq("userId", userId))
    .unique();
}

/**
 * `comment` as `viewerId` sees it on a post written by `postAuthorId`, or null when it
 * isn't shown: deleted (unless it is a top-level comment with live replies, which is a
 * placeholder), by an author hidden from the viewer, or by an account with no profile.
 */
export async function toCommentView(
  ctx: QueryCtx,
  comment: Doc<"comments">,
  viewerId: Id<"users"> | null,
  postAuthorId: Id<"users">,
  isHidden: (authorId: Id<"users">) => Promise<boolean>,
): Promise<CommentView | null> {
  const isTopLevel = comment.parentId === undefined;
  const replies = isTopLevel ? await commentReplyCount(ctx, comment._id) : 0;
  const base = {
    commentId: comment._id,
    postId: comment.postId,
    parentId: comment.parentId ?? null,
    createdAt: comment.createdAt,
    replies,
  };
  if (comment.deletedAt !== undefined) {
    if (!isTopLevel || replies === 0) return null;
    return { ...base, author: null, text: null, deleted: true, pinned: false, likes: 0, viewerLiked: false, canDelete: false, canPin: false };
  }
  if (await isHidden(comment.authorId)) return null;
  const [author, likes, liked] = await Promise.all([
    profileCard(ctx, comment.authorId, viewerId),
    commentLikeCount(ctx, comment._id),
    viewerId === null ? null : likeOf(ctx, comment._id, viewerId),
  ]);
  if (author === null) return null;
  const isPostAuthor = viewerId === postAuthorId;
  return {
    ...base,
    author,
    text: comment.text,
    deleted: false,
    pinned: comment.pinned,
    likes,
    viewerLiked: liked !== null,
    canDelete: isPostAuthor || viewerId === comment.authorId,
    canPin: isPostAuthor && isTopLevel,
  };
}

/**
 * The comment and its post, when `viewerId` may see the comment: it isn't deleted, its
 * post is visible to them (`requireVisiblePost`), and they aren't blocked either way
 * with its author. NOT_FOUND otherwise, however it is hidden.
 */
export async function requireVisibleComment(
  ctx: QueryCtx,
  viewerId: Id<"users">,
  commentId: Id<"comments">,
): Promise<{ comment: Doc<"comments">; post: Doc<"posts"> }> {
  const comment = await ctx.db.get("comments", commentId);
  if (comment === null || comment.deletedAt !== undefined) return fail("NOT_FOUND");
  const post = await requireVisiblePost(ctx, viewerId, comment.postId);
  if (comment.authorId !== viewerId && (await isBlockedEither(ctx, viewerId, comment.authorId))) return fail("NOT_FOUND");
  return { comment, post };
}
