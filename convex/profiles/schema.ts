import { defineTable } from "convex/server";
import { v } from "convex/values";

export const profilesTables = {
  // One row per user who has claimed a username. `usernameLower` is the unique key
  // (checked inside claimUsername's transaction); `username` keeps the claimed casing.
  profiles: defineTable({
    userId: v.id("users"),
    username: v.string(),
    usernameLower: v.string(),
    displayName: v.string(),
    bio: v.optional(v.string()),
    website: v.optional(v.string()),
    // `media_assets` ids once Task 5 creates that table (then tightened to v.id).
    avatarAssetId: v.optional(v.string()),
    coverAssetId: v.optional(v.string()),
    /** The single source of truth for account privacy (Task 6 reads it). */
    isPrivate: v.boolean(),
    /** Lowercased "username displayName", for people search (Task 8). */
    searchText: v.string(),
  })
    .index("by_user", ["userId"])
    .index("by_username_lower", ["usernameLower"])
    .searchIndex("search_text", { searchField: "searchText" }),
};
