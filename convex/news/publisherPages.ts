import { load } from "cheerio/slim";
import { featuredSections, RSS_FEEDS, type FeaturedEdition } from "./feeds";
import { distinctHeadlines, FEATURED_STORIES_PER_EDITION, type FeaturedStory } from "./headlines";

export function parseFeaturedStories(html: string, edition: FeaturedEdition): FeaturedStory[] {
  const $ = load(html);
  const { host } = RSS_FEEDS[edition];
  // Semafor's class suffix changes between builds. Its section heading also identifies the list.
  let links = edition === "world"
    ? $('a[class*="_wagArticle_"][href]')
    : $("#news_main .news_column.trending .tiles.trend .news_title h2 a[href]");
  if (edition === "world" && links.length === 0) {
    links = $("h2")
      .filter((_, heading) => $(heading).text().trim() === featuredSections.world)
      .first().parent().parent().siblings().find("a[href]");
  }

  const stories: FeaturedStory[] = [];
  for (const element of links) {
    const link = $(element);
    const href = link.attr("href");
    if (!href || !URL.canParse(href, `https://${host}`)) continue;
    const url = new URL(href, `https://${host}`);
    if (url.protocol !== "https:" || url.username || url.password) continue;
    if (url.host !== host && url.host !== host.replace(/^www\./, "")) continue;
    if (edition === "world" && !url.pathname.startsWith("/article/")) continue;

    const text = edition === "world" ? link.find("strong, b").first().text() || link.find("p").first().text() : link.text();
    const title = text.replace(/\s+/g, " ").trim();
    if (!title) continue;
    url.host = host;
    url.search = "";
    url.hash = "";
    stories.push({ title, url: url.href });
  }

  if (stories.length === 0) {
    throw new Error(`No stories found in ${featuredSections[edition]} (${links.length} candidate links, ${html.length} characters)`);
  }
  return distinctHeadlines(stories).slice(0, FEATURED_STORIES_PER_EDITION);
}
