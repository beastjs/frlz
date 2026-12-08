import { v, type Infer } from "convex/values";
import { DEFAULT_NEWS_CATEGORIES, type NewsCategory } from "./categories";

export const headlineValidator = v.object({
  title: v.string(),
  url: v.string(),
  source: v.string(),
  publishedAt: v.number(),
});
export type Headline = Infer<typeof headlineValidator>;
export const MAX_HEADLINE_AGE = 48 * 60 * 60 * 1000;

export const featuredStoryValidator = headlineValidator.pick("title", "url");
export type FeaturedStory = Infer<typeof featuredStoryValidator>;
export const FEATURED_STORIES_PER_EDITION = 2;

type CategorizedHeadline = Headline & { category: NewsCategory };

export function distinctHeadlines<T extends FeaturedStory>(headlines: T[]): T[] {
  const urls = new Set<string>();
  const titles = new Set<string>();
  return headlines.filter(({ title, url }) => {
    const normalizedTitle = title.normalize("NFKC").toLowerCase();
    if (urls.has(url) || titles.has(normalizedTitle)) return false;
    urls.add(url);
    titles.add(normalizedTitle);
    return true;
  });
}

export function selectHeadlines(headlines: CategorizedHeadline[]): CategorizedHeadline[] {
  const newest = [...headlines].sort((a, b) => b.publishedAt - a.publishedAt);
  // Give local and world coverage a spot when both feeds have a distinct story.
  const leading = DEFAULT_NEWS_CATEGORIES.flatMap((category) => {
    const headline = newest.find((item) => item.category === category);
    return headline ? [headline] : [];
  });
  const distinct = distinctHeadlines([...leading, ...newest]);
  const covered = new Set<NewsCategory>();
  const firstInCategory = distinct.filter(({ category }) => {
    if (covered.has(category)) return false;
    covered.add(category);
    return true;
  });
  return distinctHeadlines([...firstInCategory, ...distinct])
    .slice(0, 3)
    .sort((a, b) => b.publishedAt - a.publishedAt);
}
