import { describe, expect, test } from "vitest";
import { buildPath, matchRoute, resolveRoute, type RouteDef } from "./router";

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
  const page = () => {};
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
    expect(resolveRoute(routes, "/nope")).toEqual({ path: "/nope", params: {}, route: null });
  });
});
