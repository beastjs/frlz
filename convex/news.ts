import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation, internalQuery, mutation, query, type QueryCtx } from "./_generated/server";
import { requireRole } from "./lib/auth";
import { fail } from "./lib/errors";
import { DEFAULT_NEWS_CATEGORIES, NEWS_CATEGORIES, newsCategoryValidator } from "./news/categories";
import { featuredEditions, featuredEditionValidator, featuredSections, RSS_FEEDS, type FeaturedEdition } from "./news/feeds";
import { FEATURED_STORIES_PER_EDITION, featuredStoryValidator, headlineValidator, MAX_HEADLINE_AGE, selectHeadlines } from "./news/headlines";

const categoriesValidator = v.array(newsCategoryValidator);
const MAX_FEATURED_CACHE_AGE = 24 * 60 * 60 * 1000;

function newsSettings(ctx: QueryCtx) {
  return ctx.db.query("news_settings").withIndex("by_key", (q) => q.eq("key", "news")).unique();
}

async function readCategories(ctx: QueryCtx) {
  const settings = await newsSettings(ctx);
  return settings?.categories ?? DEFAULT_NEWS_CATEGORIES;
}

export const enabledCategories = internalQuery({
  args: {},
  returns: categoriesValidator,
  handler: readCategories,
});

export const adminCategories = query({
  args: {},
  returns: categoriesValidator,
  handler: async (ctx) => {
    await requireRole(ctx, "admin");
    return readCategories(ctx);
  },
});

export const setCategories = mutation({
  args: { categories: categoriesValidator },
  returns: v.null(),
  handler: async (ctx, { categories }) => {
    await requireRole(ctx, "admin");
    const selected = new Set(categories);
    const next = NEWS_CATEGORIES.map(({ id }) => id).filter((id) => selected.has(id));
    if (next.length === 0) return fail("VALIDATION", "Choose at least one news category.");

    const settings = await newsSettings(ctx);
    const previous = settings?.categories ?? DEFAULT_NEWS_CATEGORIES;
    if (next.length === previous.length && next.every((category, index) => category === previous[index])) return null;

    if (settings) await ctx.db.patch("news_settings", settings._id, { categories: next });
    else await ctx.db.insert("news_settings", { key: "news", categories: next });
    if (next.some((category) => !previous.includes(category))) {
      await ctx.scheduler.runAfter(0, internal.news.refresh.refresh, {});
    }
    return null;
  },
});

export const headlines = query({
  args: {},
  returns: v.array(headlineValidator.extend({ category: newsCategoryValidator })),
  handler: async (ctx) => {
    const categories = await readCategories(ctx);
    const feeds = await Promise.all(categories.map((category) =>
      ctx.db.query("news_feeds").withIndex("by_category", (q) => q.eq("category", category)).unique(),
    ));
    return selectHeadlines(feeds.flatMap((feed) => {
      if (!feed) return [];
      const { category, headlines } = feed;
      return headlines
        .filter(({ source }) => source === RSS_FEEDS[category].source)
        .map((headline) => ({ ...headline, category }));
    }));
  },
});

function featuredStoriesRow(ctx: QueryCtx, edition: FeaturedEdition) {
  return ctx.db.query("news_featured").withIndex("by_edition", (q) => q.eq("edition", edition)).unique();
}

export const featured = query({
  args: {},
  returns: v.array(featuredStoryValidator.extend({ source: v.string(), section: v.string() })),
  handler: async (ctx) => {
    const editions = await Promise.all(featuredEditions.map((edition) => featuredStoriesRow(ctx, edition)));
    return editions.flatMap((row) => row?.stories.map((story) => ({
      ...story,
      source: RSS_FEEDS[row.edition].source,
      section: featuredSections[row.edition],
    })) ?? []);
  },
});

export const saveFeatured = internalMutation({
  args: {
    startedAt: v.number(),
    results: v.array(v.object({
      edition: featuredEditionValidator,
      stories: v.union(v.array(featuredStoryValidator), v.null()),
    })),
  },
  returns: v.null(),
  handler: async (ctx, { startedAt, results }) => {
    for (const { edition, stories } of results) {
      const row = await featuredStoriesRow(ctx, edition);
      if (row && row.refreshedAt >= startedAt) continue;
      if (stories !== null) {
        const next = { refreshedAt: startedAt, stories: stories.slice(0, FEATURED_STORIES_PER_EDITION) };
        if (row) await ctx.db.patch("news_featured", row._id, next);
        else await ctx.db.insert("news_featured", { edition, ...next });
      } else if (row?.stories.length && row.refreshedAt < startedAt - MAX_FEATURED_CACHE_AGE) {
        await ctx.db.patch("news_featured", row._id, { stories: [] });
      }
    }
    return null;
  },
});

export const saveRefresh = internalMutation({
  args: {
    startedAt: v.number(),
    results: v.array(v.object({
      category: newsCategoryValidator,
      headlines: v.union(v.array(headlineValidator), v.null()),
    })),
  },
  returns: v.null(),
  handler: async (ctx, { startedAt, results }) => {
    for (const { category, headlines } of results) {
      const feed = await ctx.db.query("news_feeds").withIndex("by_category", (q) => q.eq("category", category)).unique();
      if (feed && feed.refreshedAt >= startedAt) continue;
      const recent = (headlines ?? feed?.headlines ?? []).filter(({ publishedAt }) => publishedAt >= startedAt - MAX_HEADLINE_AGE);
      if (feed) await ctx.db.patch("news_feeds", feed._id, { refreshedAt: startedAt, headlines: recent });
      else await ctx.db.insert("news_feeds", { category, refreshedAt: startedAt, headlines: recent });
    }
    return null;
  },
});
