// Comment counts, on Sharded Counters. Only convex/comments.ts changes them, in the
// mutation that changes the rows:
// - `post:<id>:comments`: the post's comments that aren't deleted, replies included
//   (PostView.counts.comments).
// - `comment:<id>:likes`: the number shown; `comments.likeCount` holds the same number
//   for the "top" sort's index (S14).
// - `comment:<id>:replies`: a top-level comment's replies that aren't deleted. It also
//   decides whether a deleted comment still shows as "Comment deleted".
import { ShardedCounter } from "@convex-dev/sharded-counter";
import { components } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

export type CommentCounterKey =
  | `post:${Id<"posts">}:comments`
  | `comment:${Id<"comments">}:likes`
  | `comment:${Id<"comments">}:replies`;

export const commentCounter = new ShardedCounter<CommentCounterKey>(components.shardedCounter, { defaultShards: 4 });

export const postCommentsKey = (postId: Id<"posts">): CommentCounterKey => `post:${postId}:comments`;
export const commentLikesKey = (commentId: Id<"comments">): CommentCounterKey => `comment:${commentId}:likes`;
export const commentRepliesKey = (commentId: Id<"comments">): CommentCounterKey => `comment:${commentId}:replies`;

async function countOf(ctx: QueryCtx, key: CommentCounterKey): Promise<number> {
  return Math.max(0, await commentCounter.count(ctx, key));
}

/** How many comments `postId` has (not deleted, replies included). */
export const postCommentCount = (ctx: QueryCtx, postId: Id<"posts">) => countOf(ctx, postCommentsKey(postId));
export const commentLikeCount = (ctx: QueryCtx, commentId: Id<"comments">) => countOf(ctx, commentLikesKey(commentId));
export const commentReplyCount = (ctx: QueryCtx, commentId: Id<"comments">) => countOf(ctx, commentRepliesKey(commentId));
