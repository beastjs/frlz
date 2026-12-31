import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import { signUp } from "../test/helpers.testing";
import { now, pilot, pilotClock, restorePilot, seedToken } from "./fixtures.testing";
import { active, DAY, RETENTION } from "./policy";

beforeEach(pilotClock);
afterEach(restorePilot);

test("expiry permits replacement before cleanup", async () => {
  const { t, as, userId } = await pilot();
  const id = await seedToken(t, userId, now + 10_000);
  const row = await t.run(ctx => ctx.db.get("api_tokens", id));
  expect(active(row!, row!.expiresAt - 1)).toBe(true);
  expect(active(row!, row!.expiresAt)).toBe(false);
  vi.setSystemTime(now + 10_000);
  await as.action(api.apiTokens.issue, { name: "replacement", days: 1 });
  expect((await as.query(api.apiTokens.list, {})).tokens).toHaveLength(2);
});

test("retention is bounded by age and batch size", async () => {
  const { t, userId } = await pilot();
  const keep = await seedToken(t, userId, now - RETENTION + DAY);
  for (let i = 0; i < 21; i++) {
    const other = await signUp(t, "old" + i);
    await seedToken(t, other.userId, now - RETENTION);
  }
  const sweep = () => t.mutation(internal.apiTokens.cleanup.sweep, {});
  expect(await sweep()).toBe(20);
  expect(await sweep()).toBe(1);
  expect(await sweep()).toBe(0);
  expect((await t.run(ctx => ctx.db.query("api_tokens").unique()))?._id).toBe(keep);
});
