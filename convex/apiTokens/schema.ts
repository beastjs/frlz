import { defineTable } from "convex/server";
import { v } from "convex/values";

export const tokenMetadata = {
  name: v.string(),
  fingerprint: v.string(),
  scope: v.literal("profile:read"),
  createdAt: v.number(),
  expiresAt: v.number(),
  revokedAt: v.optional(v.number()),
};

export const apiTokenTables = {
  api_tokens: defineTable({
    ...tokenMetadata,
    ownerId: v.id("users"),
    digest: v.string(),
    cleanupAt: v.number(),
  })
    .index("by_digest", ["digest"])
    .index("by_ownerId", ["ownerId"])
    .index("by_cleanupAt", ["cleanupAt"]),
};
