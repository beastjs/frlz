import { expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import { errorCode, setup, signUp } from "../test/helpers.testing";
import { MAX_HEADLINE_AGE } from "./headlines";
import { parseFeaturedStories } from "./publisherPages";
import { parseHeadlines } from "./rss";

const now = Date.parse("2026-12-08T06:00:00Z");

function story(title: string, publishedAt: number, source = "Philstar.com") {
  return { title, url: `https://example.com/${encodeURIComponent(title)}`, source, publishedAt };
}

test("extracts recent RSS headlines and accepts only publisher links", () => {
  const xml = `<rss><channel>
    <item><title>Markets &amp; trade</title><link>https://www.semafor.com/article/12/08/2026/markets?traffic_source=rss</link><pubDate>Tue, 08 Dec 2026 05:00:00 GMT</pubDate></item>
    <item><title>Markets &amp; trade</title><link>https://www.semafor.com/article/12/08/2026/markets</link><pubDate>Tue, 08 Dec 2026 05:00:00 GMT</pubDate></item>
    <item><title>Old story</title><link>https://www.semafor.com/article/12/04/2026/old</link><pubDate>Fri, 04 Dec 2026 00:00:00 GMT</pubDate></item>
    <item><title>Foreign link</title><link>https://www.semafor.com.example.com/</link><pubDate>Tue, 08 Dec 2026 05:00:00 GMT</pubDate></item>
  </channel></rss>`;
  expect(parseHeadlines(xml, "world", now)).toEqual([{
    title: "Markets & trade",
    url: "https://www.semafor.com/article/12/08/2026/markets",
    source: "Semafor",
    publishedAt: now - 60 * 60 * 1000,
  }]);
});

test("shows three distinct headlines with both editions and respects admin category selection", async () => {
  const t = setup();
  const admin = await signUp(t, "news_admin", { role: "admin" });
  const member = await signUp(t, "news_member");

  await t.mutation(internal.news.saveRefresh, {
    startedAt: now,
    results: [
      { category: "philippines", headlines: [story("Local lead", now - 1), story("Local follow-up", now - 2), story("Local third", now - 3)] },
      { category: "world", headlines: [story("Former publisher", now, "Al Jazeera"), story("Global lead", now - 4, "Semafor")] },
    ],
  });
  expect((await t.query(api.news.headlines, {})).map(({ title }) => title)).toEqual(["Local lead", "Local follow-up", "Global lead"]);
  expect(await errorCode(member.as.mutation(api.news.setCategories, { categories: ["philippines"] }))).toBe("FORBIDDEN");
  expect(await errorCode(admin.as.mutation(api.news.setCategories, { categories: [] }))).toBe("VALIDATION");
  await admin.as.mutation(api.news.setCategories, { categories: ["philippines", "philippines"] });
  expect(await admin.as.query(api.news.adminCategories, {})).toEqual(["philippines"]);
  expect((await t.query(api.news.headlines, {})).map(({ title }) => title)).toEqual(["Local lead", "Local follow-up", "Local third"]);
});

test("retains recent headlines when one feed fails and ignores older refreshes", async () => {
  const t = setup();
  const local = story("Local lead", now - 1);
  await t.mutation(internal.news.saveRefresh, {
    startedAt: now,
    results: [{ category: "philippines", headlines: [local] }],
  });
  await t.mutation(internal.news.saveRefresh, {
    startedAt: now + 2,
    results: [
      { category: "philippines", headlines: null },
      { category: "world", headlines: [story("Global lead", now + 1, "Semafor")] },
    ],
  });
  await t.mutation(internal.news.saveRefresh, {
    startedAt: now + 1,
    results: [{ category: "philippines", headlines: [] }],
  });
  expect((await t.query(api.news.headlines, {})).map(({ title }) => title)).toEqual(["Global lead", "Local lead"]);
  await t.mutation(internal.news.saveRefresh, {
    startedAt: now + MAX_HEADLINE_AGE + 2,
    results: [{ category: "philippines", headlines: null }, { category: "world", headlines: null }],
  });
  expect(await t.query(api.news.headlines, {})).toEqual([]);
});

test("selects two stories in each publisher's displayed order", () => {
  const semafor = `<a href="/article/elsewhere"><strong>Outside the roundup</strong></a>
    <section>
      <header><div><h2>The World at a Glance</h2></div></header>
      <div>
        <a href="/article/first?ref=homepage"><span>1</span><p><strong>Trade &amp; markets</strong> More details</p></a>
        <a href="//other-site.test/article/skipped"><strong>Foreign link</strong></a>
        <a href="/article/first"><strong>Duplicate</strong></a>
        <a href="/article/second"><strong>Regional talks</strong></a>
        <a href="/article/third"><strong>Third story</strong></a>
      </div>
    </section>`;
  const philstar = `<div id="news_main">
    <div class="news_column latest"><div class="news_title"><h2><a href="/headlines/latest">Latest story</a></h2></div></div>
    <div class="news_column trending">
      <div class="tiles trend"><div class="news_title"><h2><a href="/headlines/first">Local story</a></h2></div></div>
      <div class="tiles trend"><div class="news_title"><h2><a href="/nation/second">Second &amp; local</a></h2></div></div>
      <div class="tiles trend"><div class="news_title"><h2><a href="/nation/third">Third story</a></h2></div></div>
    </div>
  </div>`;
  expect(parseFeaturedStories(semafor, "world")).toEqual([
    { title: "Trade & markets", url: "https://www.semafor.com/article/first" },
    { title: "Regional talks", url: "https://www.semafor.com/article/second" },
  ]);
  expect(parseFeaturedStories(philstar, "philippines")).toEqual([
    { title: "Local story", url: "https://www.philstar.com/headlines/first" },
    { title: "Second & local", url: "https://www.philstar.com/nation/second" },
  ]);
});

test("publishes both featured editions and preserves a recent edition through a failed refresh", async () => {
  const t = setup();
  const world = { title: "Global lead", url: "https://www.semafor.com/article/lead" };
  const local = { title: "Local lead", url: "https://www.philstar.com/headlines/lead" };
  await t.mutation(internal.news.saveFeatured, {
    startedAt: now,
    results: [{ edition: "world", stories: [world] }, { edition: "philippines", stories: [local] }],
  });
  const nextLocal = { ...local, title: "Next local lead" };
  await t.mutation(internal.news.saveFeatured, {
    startedAt: now + 2,
    results: [{ edition: "world", stories: null }, { edition: "philippines", stories: [nextLocal] }],
  });
  await t.mutation(internal.news.saveFeatured, {
    startedAt: now + 1,
    results: [{ edition: "philippines", stories: [local] }],
  });
  expect(await t.query(api.news.featured, {})).toEqual([
    { ...world, source: "Semafor", section: "The World at a Glance" },
    { ...nextLocal, source: "Philstar.com", section: "Trending" },
  ]);
});
