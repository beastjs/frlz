import { describe, expect, test } from "vitest";
import { historyMode, searchPath, searchView } from "./search";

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
