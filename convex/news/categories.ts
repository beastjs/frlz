import { v } from "convex/values";

export const NEWS_CATEGORIES = [
  { id: "philippines", label: "Philippines" },
  { id: "world", label: "World" },
  { id: "business", label: "Business" },
  { id: "technology", label: "Technology" },
  { id: "sports", label: "Sports" },
  { id: "entertainment", label: "Entertainment" },
] as const;

export type NewsCategory = (typeof NEWS_CATEGORIES)[number]["id"];
export const newsCategoryValidator = v.union(...NEWS_CATEGORIES.map(({ id }) => v.literal(id)));
export const DEFAULT_NEWS_CATEGORIES: NewsCategory[] = ["philippines", "world"];
