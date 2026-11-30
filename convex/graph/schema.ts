import { defineTable } from "convex/server";
import { v } from "convex/values";

// The social graph: who follows, asks to follow, blocks and mutes whom. Every row is
// one directed pair; `by_pair` finds it. Account privacy is not here: it lives only in
// `profiles.isPrivate`. `convex/lib/visibility.ts` reads these tables.
export const graphTables = {
  follows: defineTable({
    followerId: v.id("users"),
    followingId: v.id("users"),
    createdAt: v.number(),
  })
    .index("by_follower", ["followerId"])
    .index("by_following", ["followingId"])
    // New followers in a time window (Task 28's live-stream stats).
    .index("by_following_and_created", ["followingId", "createdAt"])
    .index("by_pair", ["followerId", "followingId"]),

  // A pending request to follow a private account; accepting turns it into a follow.
  follow_requests: defineTable({
    fromId: v.id("users"),
    toId: v.id("users"),
    createdAt: v.number(),
  })
    .index("by_to", ["toId"])
    .index("by_pair", ["fromId", "toId"]),

  blocks: defineTable({
    blockerId: v.id("users"),
    blockedId: v.id("users"),
  })
    .index("by_blocker", ["blockerId"])
    .index("by_blocked", ["blockedId"])
    .index("by_pair", ["blockerId", "blockedId"]),

  // Muting only filters the muter's feeds and notifications; it never hides content.
  muted_users: defineTable({
    muterId: v.id("users"),
    mutedId: v.id("users"),
  })
    .index("by_muter", ["muterId"])
    .index("by_muted", ["mutedId"])
    .index("by_pair", ["muterId", "mutedId"]),
};
