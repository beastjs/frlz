import { expect, test } from "@playwright/test";
import { load } from "cheerio";

test("the initial HTML supplies both share cards without running JavaScript", async ({ request }) => {
  const response = await request.get("/");
  const $ = load(await response.text());
  function meta(attribute: "property" | "name", key: string) {
    const tag = $(`head meta[${attribute}="${key}"]`);
    expect(tag, key).toHaveLength(1);
    const value = tag.attr("content") ?? "";
    expect(value, key).toBeTruthy();
    expect(value).not.toContain("<%");
    return value;
  }

  const site = new URL(meta("property", "og:url"));
  expect(site.protocol).toBe("https:");
  expect(meta("property", "og:type")).toBe("website");
  expect(meta("property", "og:site_name")).toBe("Super Crush");
  expect(meta("property", "og:image:type")).toBe("image/png");
  expect(meta("property", "og:image:width")).toBe("1200");
  expect(meta("property", "og:image:height")).toBe("630");
  expect(meta("name", "twitter:card")).toBe("summary_large_image");

  for (const [attribute, platform, path, height] of [
    ["property", "og", "/share.png", 630],
    ["name", "twitter", "/twitter.png", 600],
  ] as const) {
    expect(meta(attribute, `${platform}:title`)).toBe($("head title").text());
    expect(meta(attribute, `${platform}:description`)).toBe(meta("name", "description"));
    expect(meta(attribute, `${platform}:image:alt`)).toContain("Super Crush");
    expect(meta(attribute, `${platform}:image`)).toBe(site.origin + path);

    const image = await request.get(path);
    expect(image.headers()["content-type"]).toContain("image/png");
    const bytes = await image.body();
    expect(bytes.length).toBeLessThan(1_000_000);
    // PNG's IHDR stores width and height as big-endian integers.
    expect(bytes.readUInt32BE(16)).toBe(1200);
    expect(bytes.readUInt32BE(20)).toBe(height);
  }
});
