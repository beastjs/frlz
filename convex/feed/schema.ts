import { defineTable } from "convex/server";
import { v } from "convex/values";

export const feedTables = {
  // The Following feed, written ahead of reads (fan-out on write): one row per post per
  // account whose Home it reaches. Rows are a delivery list, never a permission: who may
  // see the post is decided again when the feed is read (lib/visibility.ts). Written and
  // cleaned up only by feed/fanout.ts. `createdAt` is the post's, so the feed reads in
  // post order whenever a row was written (a backfill adds old posts in place).
  feed_items: defineTable({
    userId: v.id("users"),
    postId: v.id("posts"),
    authorId: v.id("users"),
    createdAt: v.number(),
  })
    .index("by_user_and_created", ["userId", "createdAt"])
    .index("by_post", ["postId"])
    .index("by_author", ["authorId"])
    .index("by_user_and_author", ["userId", "authorId"]),
};
