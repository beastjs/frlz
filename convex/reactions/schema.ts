import { defineTable } from "convex/server";
import { v } from "convex/values";
import { vReactionType } from "../lib/validators";

export const reactionsTables = {
  // A post reaction: at most one row per user per post (`by_post_and_user`); reacting
  // again changes its `type`. How many a post has is a Sharded Counter
  // (reactions/counters.ts), never a scan of this table. Written only by convex/reactions.ts.
  reactions: defineTable({
    postId: v.id("posts"),
    userId: v.id("users"),
    type: vReactionType,
    createdAt: v.number(),
  })
    .index("by_post_and_user", ["postId", "userId"])
    // Account deletion (Task 27) finds a user's reactions here.
    .index("by_user", ["userId"])
    .index("by_user_and_created", ["userId", "createdAt"]),
};
