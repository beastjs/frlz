import { defineTable } from "convex/server";
import { v } from "convex/values";

export const reelsTables = {
  // The posts in Reels: one row per post that qualifies (reels/rules.ts), written only by
  // reels/list.ts. Like `feed_items`, a row finds a post and is never a permission: who may
  // see it is decided again on every read (reels.ts).
  reels: defineTable({
    postId: v.id("posts"),
    /** The post's. */
    createdAt: v.number(),
    /** Fresh reels come before the rest. */
    fresh: v.boolean(),
    /** Order within its group, highest first. */
    rank: v.number(),
  })
    .index("by_post", ["postId"])
    .index("by_fresh_and_rank", ["fresh", "rank"])
    .index("by_fresh_and_created", ["fresh", "createdAt"]),
};
