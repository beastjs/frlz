import { defineTable } from "convex/server";
import { v } from "convex/values";

export const vUserRole = v.union(v.literal("user"), v.literal("moderator"), v.literal("admin"));
export const vUserStatus = v.union(v.literal("active"), v.literal("suspended"), v.literal("deleted"));

export const usersTables = {
  // One row per Firebase account. `tokenIdentifier` is Convex's canonical identity key
  // (issuer + subject); never parse it. `firebaseUid` comes from `identity.subject`.
  users: defineTable({
    tokenIdentifier: v.string(),
    firebaseUid: v.string(),
    email: v.optional(v.string()),
    role: vUserRole,
    status: vUserStatus,
    /** Verified badge, granted by staff (not email verification). */
    verified: v.boolean(),
    createdAt: v.number(),
  })
    .index("by_token", ["tokenIdentifier"])
    .index("by_created", ["createdAt"])
    .index("by_status", ["status"])
    .index("by_role_and_status", ["role", "status"]),
  // A one-way fingerprint blocks old Firebase credentials after their account row is gone.
  deleted_identities: defineTable({
    fingerprint: v.string(),
  }).index("by_fingerprint", ["fingerprint"]),
};
