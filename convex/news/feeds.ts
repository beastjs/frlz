import { v } from "convex/values";
import type { NewsCategory } from "./categories";

function gma(path: string) {
  return {
    source: "GMA News Online",
    host: "www.gmanetwork.com",
    url: `https://data.gmanetwork.com/gno/rss/${path}/feed.xml`,
  };
}

export const RSS_FEEDS = {
  philippines: {
    source: "Philstar.com",
    host: "www.philstar.com",
    url: "https://www.philstar.com/rss/headlines",
  },
  world: {
    source: "Semafor",
    host: "www.semafor.com",
    url: "https://www.semafor.com/rss.xml",
  },
  business: gma("money"),
  technology: { source: "TechCrunch", host: "techcrunch.com", url: "https://techcrunch.com/feed/" },
  sports: gma("sports"),
  entertainment: gma("showbiz"),
} satisfies Record<NewsCategory, { source: string; host: string; url: string }>;

export const featuredEditions = ["world", "philippines"] as const;
export type FeaturedEdition = (typeof featuredEditions)[number];
export const featuredEditionValidator = v.union(...featuredEditions.map((edition) => v.literal(edition)));
export const featuredSections = {
  world: "The World at a Glance",
  philippines: "Trending",
} satisfies Record<FeaturedEdition, string>;
