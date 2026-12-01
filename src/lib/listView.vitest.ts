import { describe, expect, test } from "vitest";
import { listView } from "./listView";

describe("listView", () => {
  test("shows the list as soon as it has rows", () => {
    expect(listView("canLoadMore", 3)).toBe("list");
    expect(listView("loadingMore", 1)).toBe("list");
    expect(listView("exhausted", 2)).toBe("list");
  });

  test("empty only once every page is loaded", () => {
    expect(listView("exhausted", 0)).toBe("empty");
  });

  test("an empty page with more to come keeps loading, not empty", () => {
    // A page whose rows were all filtered out (blocks, deleted accounts) is not the end.
    expect(listView("canLoadMore", 0)).toBe("loading");
    expect(listView("loadingMore", 0)).toBe("loading");
    expect(listView("loading", 0)).toBe("loading");
  });
});
