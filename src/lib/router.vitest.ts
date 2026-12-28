import { componentLoader } from "./componentLoader";
import { describe, expect, test } from "vitest";
import { buildPath, createHistory, matchRoute, parseQuery, queryLocation, resolveLocation, resolveRoute, type BrowserLike, type RouteDef } from "./router";

describe("matchRoute", () => {
  test("captures a named param", () => {
    expect(matchRoute("/u/:username", "/u/ana")).toEqual({ username: "ana" });
  });

  test("returns null when a param segment is missing", () => {
    expect(matchRoute("/u/:username", "/u")).toBeNull();
  });

  test("ignores a trailing slash", () => {
    expect(matchRoute("/u/:username", "/u/ana/")).toEqual({ username: "ana" });
  });

  test("URI-decodes params", () => {
    expect(matchRoute("/u/:username", "/u/ana%20maria")).toEqual({ username: "ana maria" });
    expect(matchRoute("/u/:username", "/u/%C3%B1u")).toEqual({ username: "ñu" });
  });

  test("matches static paths with no params", () => {
    expect(matchRoute("/", "/")).toEqual({});
    expect(matchRoute("/creator/go-live", "/creator/go-live")).toEqual({});
  });

  test("rejects extra or different segments", () => {
    expect(matchRoute("/u/:username", "/u/ana/posts")).toBeNull();
    expect(matchRoute("/explore", "/explorer")).toBeNull();
    expect(matchRoute("/", "/explore")).toBeNull();
  });

  test("returns null for a malformed escape instead of throwing", () => {
    expect(matchRoute("/u/:username", "/u/%E0%A4%A")).toBeNull();
  });
});

describe("buildPath", () => {
  test("fills and encodes params", () => {
    expect(buildPath("/u/:username", { username: "ana maria" })).toBe("/u/ana%20maria");
  });

  test("throws on a missing param", () => {
    expect(() => buildPath("/u/:username", {})).toThrow(/username/);
  });
});

describe("resolveRoute", () => {
  const page = componentLoader(async () => ({ default: () => {} }));
  const routes: RouteDef[] = [
    { path: "/", page, title: "Home", auth: "required" },
    { path: "/u/:username", page, title: "Profile", auth: "optional" },
  ];

  test("returns the first matching route with its params", () => {
    const match = resolveRoute(routes, "/u/ana");
    expect(match.route).toBe(routes[1]);
    expect(match.params).toEqual({ username: "ana" });
  });

  test("returns a null route for an unknown path", () => {
    expect(resolveRoute(routes, "/nope")).toEqual({ path: "/nope", params: {}, route: null, search: "", query: {} });
  });
});

describe("parseQuery", () => {
  test("reads each key's first value, decoded", () => {
    expect(parseQuery("?q=ana%20maria&tab=people&tab=posts")).toEqual({ q: "ana maria", tab: "people" });
    expect(parseQuery("?q=a+b")).toEqual({ q: "a b" });
    expect(parseQuery("")).toEqual({});
  });

  test.each(["toString", "constructor", "__proto__", "hasOwnProperty", "valueOf"])(
    "%s parses as an ordinary key",
    (key) => {
      const query = parseQuery(`?${key}=one&${key}=two`);
      expect(Object.hasOwn(query, key)).toBe(true);
      expect(query[key]).toBe("one");
      expect(Object.keys(query)).toEqual([key]);
    },
  );

  test("a prototype key does not change what other keys read", () => {
    const query = parseQuery("?__proto__=x&q=ana");
    expect(query.q).toBe("ana");
    expect(Object.getPrototypeOf(query)).toBe(Object.prototype);
  });
});

describe("resolveLocation", () => {
  const page = componentLoader(async () => ({ default: () => {} }));
  const routes: RouteDef[] = [{ path: "/search", page, title: "Search", auth: "optional" }];

  test("matches the path and reads the query string", () => {
    const match = resolveLocation(routes, "/search?q=ana");
    expect(match.route).toBe(routes[0]);
    expect(match.path).toBe("/search");
    expect(match.search).toBe("?q=ana");
    expect(match.query).toEqual({ q: "ana" });
  });
});

/** A stand-in for `window`: history entries, a location that follows them, and popstate. */
function fakeBrowser(start: string) {
  const entries = [start];
  let index = 0;
  const popListeners = new Set<() => void>();
  const scrolls: string[] = [];
  const location = { pathname: "", search: "", hash: "", href: "" };
  const sync = () => {
    const url = new URL(entries[index], "https://super-crush.test");
    Object.assign(location, { pathname: url.pathname, search: url.search, hash: url.hash, href: url.href });
  };
  sync();
  const browser: BrowserLike = {
    location,
    history: {
      pushState: (_state, _unused, url) => {
        entries.splice(index + 1, entries.length, String(url));
        index = entries.length - 1;
        sync();
      },
      replaceState: (_state, _unused, url) => {
        entries[index] = String(url);
        sync();
      },
    },
    scrollTo: () => {
      scrolls.push(location.pathname + location.search + location.hash);
    },
    addEventListener: (_type, listener) => popListeners.add(listener),
    removeEventListener: (_type, listener) => popListeners.delete(listener),
  };
  const go = (delta: number) => {
    index += delta;
    sync();
    for (const listener of popListeners) listener();
  };
  return { browser, scrolls, back: () => go(-1), forward: () => go(1) };
}

describe("history store", () => {
  test("a change to the query string alone gives subscribers a new snapshot", () => {
    const fake = fakeBrowser("/search?q=an");
    const history = createHistory(() => fake.browser);
    let calls = 0;
    const unsubscribe = history.subscribe(() => calls++);
    expect(history.getSnapshot()).toBe("/search?q=an");

    history.navigate("/search?q=ana", { replace: true });
    expect(calls).toBe(1);
    expect(history.getSnapshot()).toBe("/search?q=ana");

    history.navigate("/search?q=anab");
    expect(history.getSnapshot()).toBe("/search?q=anab");
    // Back and forward (popstate) move the snapshot with the URL.
    fake.back();
    expect(history.getSnapshot()).toBe("/search?q=ana");
    fake.forward();
    expect(history.getSnapshot()).toBe("/search?q=anab");
    expect(calls).toBe(4);
    unsubscribe();
  });

  test("navigate scrolls to the top only when the path changes", () => {
    const fake = fakeBrowser("/search");
    const history = createHistory(() => fake.browser);
    history.navigate("/search?q=ana");
    history.navigate("/search?q=ana#people");
    history.navigate("/search#top");
    expect(fake.scrolls).toEqual([]);
    history.navigate("/u/ana");
    expect(fake.scrolls).toEqual(["/u/ana"]);
    // Replacing never scrolls.
    history.navigate("/explore", { replace: true });
    expect(fake.scrolls).toEqual(["/u/ana"]);
  });

  test("navigating to the current URL does nothing", () => {
    const fake = fakeBrowser("/search?q=ana");
    const history = createHistory(() => fake.browser);
    let calls = 0;
    history.subscribe(() => calls++);
    history.navigate("/search?q=ana");
    expect(calls).toBe(0);
    expect(fake.scrolls).toEqual([]);
  });
});

describe("queryLocation", () => {
  const at = { pathname: "/u/ana", hash: "" };

  test("puts the query on the page it was made for, keeping the hash", () => {
    expect(queryLocation(at, "/u/ana", new URLSearchParams({ tab: "media" }))).toBe("/u/ana?tab=media");
    expect(queryLocation({ ...at, hash: "#x" }, "/u/ana", new URLSearchParams({ q: "a&b c", tab: "media" }))).toBe("/u/ana?q=a%26b+c&tab=media#x");
  });

  test("an empty query leaves no question mark", () => {
    expect(queryLocation(at, "/u/ana", new URLSearchParams())).toBe("/u/ana");
  });

  test("a late update for a page already left goes nowhere", () => {
    expect(queryLocation({ pathname: "/p/1", hash: "" }, "/u/ana", new URLSearchParams({ tab: "media" }))).toBeNull();
  });
});

test("each new history entry gets its own state, and replacing keeps the one it has", () => {
  const states: unknown[] = [];
  let state: unknown = null;
  const location = { pathname: "/u/ana", search: "", hash: "", href: "https://example.test/u/ana" };
  const write = (data: unknown) => {
    state = data;
    states.push(data);
  };
  const browser: BrowserLike = {
    location,
    history: { get state() { return state; }, pushState: write, replaceState: write },
    scrollTo: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  let entries = 0;
  const history = createHistory(() => browser, () => {}, () => ({ entry: ++entries }));
  history.navigate("/p/1");
  history.navigate("/p/1?tab=media", { replace: true });
  history.navigate("/p/2");
  expect(states).toEqual([{ entry: 1 }, { entry: 1 }, { entry: 2 }]);
});
