import { describe, expect, test } from "vitest";
import type { RouteDef } from "./router";
import { pageTitle, postTitle, profileTitle } from "./routeTitle";

describe("pageTitle", () => {
  const page = () => {};
  const home: RouteDef = { path: "/", page, auth: "required", title: "Home" };
  const explore: RouteDef = { path: "/explore", page, auth: "optional", title: "Explore" };

  test("suffixes the route's title with the app name", () => {
    expect(pageTitle(explore)).toBe("Explore · freshpic");
  });

  test("is just the app name on Home", () => {
    expect(pageTitle(home)).toBe("freshpic");
  });

  test("names the 404 page when no route matched", () => {
    expect(pageTitle(null)).toBe("Page not found · freshpic");
  });
});

describe("profileTitle", () => {
  test("names the person and their username", () => {
    expect(profileTitle("Ana Lima", "ana")).toBe("Ana Lima (@ana) · freshpic");
  });
});

describe("postTitle", () => {
  test("names the author", () => {
    expect(postTitle("Ana Lima", "ana")).toBe("Post by Ana Lima (@ana) · freshpic");
  });
});
