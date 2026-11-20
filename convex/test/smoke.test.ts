// Harness check only: proves the convex-test setup starts.
import { expect, test } from "vitest";
import { setup } from "./helpers.testing";

test("setup() starts a convex-test backend", async () => {
  const t = setup();
  const scheduled = await t.run((ctx) =>
    ctx.db.system.query("_scheduled_functions").collect(),
  );
  expect(scheduled).toEqual([]);
});
