import { defineTable } from "convex/server";
import { v } from "convex/values";
import { vStoredLinkPreview } from "../lib/linkPreviews";
import { vPostStatus, vPostType, vVisibility } from "../lib/validators";

export const postsTables = {
  // One row per post. Who may see it is decided by lib/visibility.ts (`canViewPost`),
  // never here. Deleting sets `deletedAt` (the row stays for moderation and purge).
  posts: defineTable({
    authorId: v.id("users"),
    type: vPostType,
    /** Trimmed; absent when the post has no text. At most POST_TEXT_MAX characters. */
    text: v.optional(v.string()),
    linkPreview: v.optional(vStoredLinkPreview),
    visibility: vVisibility,
    /** Only `published` posts follow the visibility rules; see `canViewPost`. */
    status: vPostStatus,
    /**
     * A repost's original (Task 12, S11). A repost has the original's `type`, no text and
     * no media, and is `public` and `published`; it never counts toward post counts.
     */
    repostOfId: v.optional(v.id("posts")),
    /** The broadcast a `live_announcement` or `replay` post belongs to (one of each per session). */
    liveSessionId: v.optional(v.id("live_stream_sessions")),
    location: v.optional(v.string()),
    /** When the text last changed after posting. */
    editedAt: v.optional(v.number()),
    deletedAt: v.optional(v.number()),
    moderationDisposition: v.optional(v.union(v.literal("hidden"), v.literal("removed"))),
    createdAt: v.number(),
  })
    .index("by_author_and_created", ["authorId", "createdAt"])
    .index("by_author_and_edited", ["authorId", "editedAt"])
    .index("by_visibility_and_status_and_created", ["visibility", "status", "createdAt"])
    .index("by_live_session", ["liveSessionId"])
    // A post's reposts, and one account's repost of it (one per user per post).
    .index("by_repost_of", ["repostOfId"])
    .index("by_author_and_repost_of", ["authorId", "repostOfId"])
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

  // Who an "Only you" post is shared with (posts/shares.ts), at most SHARE_PEOPLE_MAX per
  // post. A row alone grants nothing: lib/visibility.ts#isSharedWith decides, and compares
  // `_creationTime` with the two follows'.
  post_shares: defineTable({
    postId: v.id("posts"),
    /** The post's author. */
    ownerId: v.id("users"),
    /** Who may open it. */
    userId: v.id("users"),
  })
    .index("by_post_and_user", ["postId", "userId"])
    .index("by_owner_and_user", ["ownerId", "userId"])
    .index("by_user", ["userId"]),

  // A public post's drawn share card (posts/shareCardStore.ts), at most one per post. `version`
  // is the card it shows (posts/share.ts): one that no longer matches is never served.
  share_cards: defineTable({
    postId: v.id("posts"),
    version: v.string(),
    imageId: v.id("_storage"),
  }).index("by_post", ["postId"]),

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

  // Someone named with @username in a post or a comment. Usernames are resolved to
  // accounts when the text is written; unknown ones are ignored, and the author
  // mentioning themselves is not recorded. A comment's mentions carry its post too.
  mentions: defineTable({
    /** Who was mentioned. */
    userId: v.id("users"),
    postId: v.optional(v.id("posts")),
    /** Set when the mention is in a comment (on `postId`). */
    commentId: v.optional(v.id("comments")),
    authorId: v.id("users"),
    createdAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_author", ["authorId"])
    // A post's own mentions are `eq("commentId", undefined)`.
    .index("by_post_and_comment", ["postId", "commentId"])
    .index("by_comment", ["commentId"]),
};
