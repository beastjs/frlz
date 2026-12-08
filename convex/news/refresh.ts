"use node";

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";
import type { NewsCategory } from "./categories";
import { featuredEditions, RSS_FEEDS } from "./feeds";
import { parseFeaturedStories } from "./publisherPages";
import { parseHeadlines } from "./rss";

// Semafor's feed includes a large archive of recent articles.
const MAX_RSS_LENGTH = 2_000_000;
const MAX_HOMEPAGE_LENGTH = 5_000_000;

async function fetchText(url: string, maxLength: number): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const text = await response.text();
  if (text.length > maxLength) throw new Error("Publisher response is too large");
  return text;
}

export const refresh = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const startedAt = Date.now();
    const categories: NewsCategory[] = await ctx.runQuery(internal.news.enabledCategories, {});
    const results = await Promise.all(categories.map(async (category) => {
      try {
        const xml = await fetchText(RSS_FEEDS[category].url, MAX_RSS_LENGTH);
        return { category, headlines: parseHeadlines(xml, category, startedAt) };
      } catch (error) {
        console.warn(`News feed failed for ${category}:`, error);
        return { category, headlines: null };
      }
    }));
    await ctx.runMutation(internal.news.saveRefresh, { startedAt, results });
    return null;
  },
});

export const refreshFeatured = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const startedAt = Date.now();
    const results = await Promise.all(featuredEditions.map(async (edition) => {
      try {
        const html = await fetchText(`https://${RSS_FEEDS[edition].host}/`, MAX_HOMEPAGE_LENGTH);
        return { edition, stories: parseFeaturedStories(html, edition) };
      } catch (error) {
        console.warn(`Featured news failed for ${edition}:`, error);
        return { edition, stories: null };
      }
    }));
    await ctx.runMutation(internal.news.saveFeatured, { startedAt, results });
    return null;
  },
});
