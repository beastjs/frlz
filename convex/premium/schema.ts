import { defineTable } from "convex/server";
import { v } from "convex/values";

export const premiumTables = {
  premium_accounts: defineTable({
    userId: v.id("users"),
    token: v.string(),
    priceId: v.string(),
    origin: v.string(),
    live: v.boolean(),
    expiresAt: v.number(),
    stripeSessionId: v.optional(v.string()),
    stripeSubscriptionId: v.optional(v.string()),
    paidThrough: v.optional(v.number()),
  }).index("by_user", ["userId"]),
};
