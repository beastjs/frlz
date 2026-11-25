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
    // Ready images the owner uploaded; URLs are resolved at read time (ProfileView).
    avatarAssetId: v.optional(v.id("media_assets")),
    coverAssetId: v.optional(v.id("media_assets")),
    /** The single source of truth for account privacy (Task 6 reads it). */
    isPrivate: v.boolean(),
    /** Lowercased "username displayName", for people search (Task 8). */
    searchText: v.string(),
    /**
     * `users.status === "active"`, copied here so people search can leave suspended and
     * deleted accounts out inside the search index. Written only through
     * `users/status.ts#setUserStatus` (and `claimUsername`). Optional only so the schema
     * deploys onto rows written before Task 8; `profiles/migrations.ts#backfillActive`
     * fills those in, and a row without it never shows in search.
     */
    active: v.optional(v.boolean()),
  })
    .index("by_user", ["userId"])
    .index("by_username_lower", ["usernameLower"])
    .searchIndex("search_text", { searchField: "searchText", filterFields: ["active"] }),
};
