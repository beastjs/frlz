import { defineTable } from "convex/server";
import { v } from "convex/values";
import { vVisibility } from "../lib/validators";
import { newsCategoryValidator } from "../news/categories";
import { featuredEditionValidator } from "../news/feeds";
import { featuredStoryValidator, headlineValidator } from "../news/headlines";

export const discoveryTables = {
  categories: defineTable({
    slug: v.string(),
    name: v.string(),
    order: v.number(),
    archived: v.optional(v.boolean()),
  })
    .index("by_slug", ["slug"])
    .index("by_order", ["order"]),

  live_defaults: defineTable({
    key: v.literal("live"),
    categoryId: v.optional(v.id("categories")),
    visibility: vVisibility,
  }).index("by_key", ["key"]),

  news_settings: defineTable({
    key: v.literal("news"),
    categories: v.array(newsCategoryValidator),
  }).index("by_key", ["key"]),

  news_feeds: defineTable({
    category: newsCategoryValidator,
    refreshedAt: v.number(),
    headlines: v.array(headlineValidator),
  }).index("by_category", ["category"]),

  news_featured: defineTable({
    edition: featuredEditionValidator,
    refreshedAt: v.number(),
    stories: v.array(featuredStoryValidator),
  }).index("by_edition", ["edition"]),

  // Periodic writes let rolling windows expire even during quiet periods.
  discovery_clock: defineTable({
    key: v.union(v.literal("trending"), v.literal("scores")),
    at: v.number(),
  }).index("by_key", ["key"]),

  post_scores: defineTable({
    postId: v.id("posts"),
    baseScore: v.number(),
    updatedAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_score", ["baseScore"])
    .index("by_post", ["postId"])
    .index("by_expiry", ["expiresAt"]),

  creator_scores: defineTable({
    userId: v.id("users"),
    followers: v.number(),
    updatedAt: v.number(),
  })
    .index("by_followers", ["followers"])
    .index("by_user", ["userId"]),
};
