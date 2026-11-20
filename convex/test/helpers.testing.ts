// Shared convex-test harness. The `.testing.ts` name (two dots) keeps this file
// out of `convex dev`/`convex deploy` pushes, like `*.test.ts`.
import { convexTest, type TestConvex } from "convex-test";
import schema from "../schema";

export type Test = TestConvex<typeof schema>;

/**
 * The single place Convex components are registered for tests, e.g.
 *   import { register as registerR2 } from "@convex-dev/r2/test";
 *   registerR2(t);
 */
function registerComponents(_t: Test): void {}

/** A fresh in-memory backend per test. convex-test finds `convex/` itself. */
export function setup(): Test {
  const t = convexTest(schema);
  registerComponents(t);
  return t;
}
