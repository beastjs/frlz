import { defineTable } from "convex/server";
import { v } from "convex/values";
import { vPostStatus, vPostType, vVisibility } from "../lib/validators";

export const postsTables = {
  // One row per post. Who may see it is decided by lib/visibility.ts (`canViewPost`),
  // never here. Deleting sets `deletedAt` (the row stays for moderation and purge).
  posts: defineTable({
    authorId: v.id("users"),
    type: vPostType,
    /** Trimmed; absent when the post has no text. At most POST_TEXT_MAX characters. */
    text: v.optional(v.string()),
    visibility: vVisibility,
    /** Only `published` posts follow the visibility rules; see `canViewPost`. */
    status: vPostStatus,
    /** A repost's original (Task 12). */
    repostOfId: v.optional(v.id("posts")),
    /** The stream a live announcement or replay belongs to. A string until Task 13 adds `live_sessions`. */
    liveSessionId: v.optional(v.string()),
    location: v.optional(v.string()),
    /** When the text last changed after posting. */
    editedAt: v.optional(v.number()),
    deletedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_author_and_created", ["authorId", "createdAt"])
    .index("by_live_session", ["liveSessionId"])
    // `status` is a filter field so post search (Task 23) leaves removed and processing
    // posts out inside the index.
    .searchIndex("search_text", { searchField: "text", filterFields: ["visibility", "status"] }),

  // A post's images, in `order` (0 first). Each asset belongs to at most one post: /img/
  // decides from this table whether an image needs a post's token (media/serve.ts).
  post_media: defineTable({
    postId: v.id("posts"),
    assetId: v.id("media_assets"),
    order: v.number(),
  })
    .index("by_post", ["postId"])
    .index("by_asset", ["assetId"]),

  // One row per tag ever used (its identity; rows stay when no post uses it any more).
  // How many live posts use it is a Sharded Counter: posts/counters.ts#hashtagCount.
  hashtags: defineTable({
    tag: v.string(),
  }).index("by_tag", ["tag"]),

  // One row per tag per live post. `createdAt` is the post's, so a tag page and trending
  // (Task 22, `by_created`: recent rows across all tags) read in post order.
  post_hashtags: defineTable({
    postId: v.id("posts"),
    tag: v.string(),
    createdAt: v.number(),
  })
    .index("by_tag_and_created", ["tag", "createdAt"])
    .index("by_post", ["postId"])
    .index("by_created", ["createdAt"]),

  // Someone named with @username in a post (or, from Task 12, a comment). Usernames are
  // resolved to accounts when the post is written; unknown ones are ignored, and the
  // author mentioning themselves is not recorded.
  mentions: defineTable({
    /** Who was mentioned. */
    userId: v.id("users"),
    postId: v.optional(v.id("posts")),
    /** A string until Task 12 adds `comments`. */
    commentId: v.optional(v.string()),
    authorId: v.id("users"),
    createdAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_post", ["postId"]),
};
