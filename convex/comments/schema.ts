import { defineTable } from "convex/server";
import { v } from "convex/values";
import { vStoredLinkPreview } from "../lib/linkPreviews";

export const commentsTables = {
  // A comment under a post. Replies are one level deep: a reply's `parentId` is always a
  // top-level comment (replying to a reply attaches to its parent). Deleting sets
  // `deletedAt`; a deleted top-level comment that still has replies reads as "Comment
  // deleted". Who may see one is the post's rules plus blocks and mutes, checked when
  // read (comments/view.ts). Written only by convex/comments.ts.
  comments: defineTable({
    postId: v.id("posts"),
    authorId: v.id("users"),
    /** The top-level comment this replies to; absent for a top-level comment. */
    parentId: v.optional(v.id("comments")),
    /** Trimmed, 1 to COMMENT_TEXT_MAX characters. */
    text: v.string(),
    linkPreview: v.optional(vStoredLinkPreview),
    /** At most one pinned comment per post, and only a top-level one. */
    pinned: v.boolean(),
    /**
     * Likes: the number shown, and the "top" sort's index (S14: a Sharded Counter can't
     * back one). Changed by comments.like / unlike with the like row; the cost is write
     * contention on a viral comment.
     */
    likeCount: v.number(),
    deletedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    // Top-level comments are the rows with no `parentId`, so a post's thread pages never
    // walk through its replies: `eq("parentId", undefined)`.
    .index("by_post_and_parent_and_created", ["postId", "parentId", "createdAt"])
    .index("by_post_and_parent_and_likes", ["postId", "parentId", "likeCount"])
    .index("by_post_and_pinned", ["postId", "pinned"])
    // A comment's replies, oldest first (`_creationTime` breaks the tie).
    .index("by_parent", ["parentId"])
    // Spam checks use the time range; account deletion can use the author prefix.
    .index("by_author_and_created", ["authorId", "createdAt"]),

  // Who liked which comment: at most one row per user per comment.
  comment_likes: defineTable({
    commentId: v.id("comments"),
    userId: v.id("users"),
    createdAt: v.number(),
  })
    .index("by_comment_and_user", ["commentId", "userId"])
    .index("by_user", ["userId"]),
};
