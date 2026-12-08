import { XMLParser } from "fast-xml-parser";
import type { NewsCategory } from "./categories";
import { RSS_FEEDS } from "./feeds";
import { distinctHeadlines, MAX_HEADLINE_AGE, type Headline } from "./headlines";

const parser = new XMLParser({
  ignoreDeclaration: true,
  ignorePiTags: true,
  parseTagValue: false,
  isArray: (_name, path) => path === "rss.channel.item",
});

export function parseHeadlines(xml: string, category: NewsCategory, now: number): Headline[] {
  if (/<!DOCTYPE\b/i.test(xml)) throw new Error("Unexpected RSS document type");
  const { host, source } = RSS_FEEDS[category];
  const document = parser.parse(xml) as { rss?: { channel?: { item?: unknown[] } } };
  const items = document.rss?.channel?.item;
  if (!Array.isArray(items)) throw new Error("Missing RSS items");

  const headlines: Headline[] = [];
  for (const item of items) {
    if (typeof item !== "object" || item === null) continue;
    const { title, link, pubDate } = item as Record<string, unknown>;
    if (typeof title !== "string" || typeof link !== "string" || typeof pubDate !== "string") continue;

    const text = title.replace(/\s+/g, " ").trim();
    const publishedAt = Date.parse(pubDate);
    const url = URL.canParse(link) ? new URL(link) : null;
    if (!text || !Number.isFinite(publishedAt) || publishedAt < now - MAX_HEADLINE_AGE) continue;
    if (!url || url.protocol !== "https:" || url.host !== host || url.username || url.password) continue;
    url.searchParams.delete("traffic_source");
    url.hash = "";
    headlines.push({ title: text, url: url.href, source, publishedAt });
  }

  return distinctHeadlines(headlines.sort((a, b) => b.publishedAt - a.publishedAt)).slice(0, 8);
}
