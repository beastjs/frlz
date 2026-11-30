import { defineTable } from "convex/server";
import { v } from "convex/values";

export const discoveryTables = {
  categories: defineTable({
    slug: v.string(),
    name: v.string(),
    order: v.number(),
  })
    .index("by_slug", ["slug"])
    .index("by_order", ["order"]),

  // A periodic write lets the rolling window expire even during quiet periods.
  discovery_clock: defineTable({
    key: v.literal("trending"),
    at: v.number(),
  }).index("by_key", ["key"]),
};
