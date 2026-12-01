import { defineTable } from "convex/server";
import { v } from "convex/values";

export const bookmarksTables = {
  // A post someone saved for later. A row is never a permission: bookmarks.list asks
  // the visibility rules again on every read. `createdAt` is when it was saved, so the
  // list reads newest saved first. Written only by convex/bookmarks.ts.
  bookmarks: defineTable({
    userId: v.id("users"),
    postId: v.id("posts"),
    createdAt: v.number(),
  })
    .index("by_user_and_created", ["userId", "createdAt"])
    .index("by_post", ["postId"])
    .index("by_user_and_post", ["userId", "postId"]),
};
