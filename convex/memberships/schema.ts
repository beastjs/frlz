import { defineTable } from "convex/server";
import { v } from "convex/values";
import { membershipOfferFields, vMembershipOffer } from "./rules";

export const membershipTables = {
  membership_offers: defineTable({
    creatorId: v.id("users"),
    ...membershipOfferFields,
    enabled: v.boolean(),
  })
    .index("by_creator", ["creatorId"])
    .index("by_enabled", ["enabled"]),

  memberships: defineTable({
    creatorId: v.id("users"),
    fanId: v.id("users"),
    creatorName: v.string(),
    // A checkout attempt uses the same terms across retries, even after a creator edits the offer.
    offer: vMembershipOffer,
    attempt: v.string(),
    startedAt: v.number(),
    origin: v.string(),
    expired: v.boolean(),
    stripeSessionId: v.optional(v.string()),
    stripeSubscriptionId: v.optional(v.string()),
  })
    .index("by_fan_and_creator", ["fanId", "creatorId"])
    .index("by_creator", ["creatorId"]),
};
