import { describe, expect, test } from "vitest";
import { historyMode, searchPath, searchTab, searchView } from "./search";

describe("searchPath", () => {
  test("puts the trimmed query in ?q=, encoded", () => {
    expect(searchPath("ana")).toBe("/search?q=ana");
    expect(searchPath("  ana maria ")).toBe("/search?q=ana%20maria");
    expect(searchPath("a&b=c#d")).toBe("/search?q=a%26b%3Dc%23d");
  });

  test("an empty query is plain /search", () => {
    expect(searchPath("")).toBe("/search");
    expect(searchPath("   ")).toBe("/search");
  });

  test("preserves a selected tab with or without a query", () => {
    expect(searchPath("  #café ", "tags")).toBe("/search?q=%23caf%C3%A9&tab=tags");
    expect(searchPath("", "live")).toBe("/search?tab=live");
    expect(searchPath("music", "all")).toBe("/search?q=music");
  });
});

test("unknown or missing tabs open All", () => {
  expect(searchTab("posts")).toBe("posts");
  expect(searchTab("streams")).toBe("all");
  expect(searchTab(undefined)).toBe("all");
});

describe("historyMode", () => {
  test("starting a search adds a history entry", () => {
    expect(historyMode("")).toBe("push");
  });

  test("refining a search replaces it, so Back leaves the search in one step", () => {
    expect(historyMode("a")).toBe("replace");
  });
});

describe("searchView", () => {
  test("idle without a query", () => {
    expect(searchView("", undefined)).toBe("idle");
    expect(searchView("", [])).toBe("idle");
  });

  test("loading until the first answer, then results or none", () => {
    expect(searchView("ana", undefined)).toBe("loading");
    expect(searchView("ana", [])).toBe("empty");
    expect(searchView("ana", [{}])).toBe("results");
  });
});
