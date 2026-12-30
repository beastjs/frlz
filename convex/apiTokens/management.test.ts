import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import { errorCode, signUp } from "../test/helpers.testing";
import { pilot, pilotClock, restorePilot, now } from "./fixtures.testing";
import { DAY, TOKEN_PATTERN, tokenDigest } from "./policy";

beforeEach(pilotClock);
afterEach(restorePilot);
const args = { name: "Desktop", days: 7 };
const tokens = api.apiTokens;

test("only a recently signed-in Google owner with a profile can issue", async () => {
  const { t, identity, userId, as } = await pilot();
  expect(await errorCode(t.action(tokens.issue, args))).toBe("UNAUTHENTICATED");
  expect(await errorCode(t.query(tokens.list, {}))).toBe("UNAUTHENTICATED");
  for (const change of [
    { tokenIdentifier: "other|uid-pilot" },
    { aud: "wrong-project" },
    { issuer: "https://securetoken.google.com/other-project" },
    { firebase: { sign_in_provider: "password" } },
    { auth_time: identity.auth_time - 301, iat: identity.auth_time },
    { auth_time: identity.auth_time + 1 },
    { auth_time: null },
  ]) {
    expect(await errorCode(t.withIdentity({ ...identity, ...change }).action(tokens.issue, args)))
      .toBe("tokenIdentifier" in change ? "UNAUTHENTICATED" : "FORBIDDEN");
  }
  const other = await signUp(t, "staff", { role: "admin" });
  const staff = t.withIdentity({ ...identity, subject: "uid-staff", tokenIdentifier: "firebase|uid-staff" });
  expect(await errorCode(staff.action(tokens.issue, args))).toBe("FORBIDDEN");
  const fresh = await signUp(t, "fresh", { claim: false });
  vi.stubEnv("API_OWNER_ID", fresh.userId);
  const unclaimed = t.withIdentity({ ...identity, subject: "uid-fresh", tokenIdentifier: "firebase|uid-fresh" });
  expect(await errorCode(unclaimed.action(tokens.issue, args))).toBe("FORBIDDEN");
  vi.stubEnv("API_OWNER_ID", userId);
  await t.run(ctx => ctx.db.patch("users", userId, { status: "suspended" }));
  expect(await errorCode(as.action(tokens.issue, args))).toBe("ACCOUNT_SUSPENDED");
  expect((await other.as.query(tokens.list, {})).tokens).toHaveLength(0);
});

test("validate direct calls and lifetime, never persist or relist a secret", async () => {
  const { t, as, userId } = await pilot();
  for (const extra of [{ ownerId: userId }, { scopes: ["posts:write"] }, { scope: "profile:read" },
    { authToken: "untrusted" }, { auth_time: now / 1000 },
    { days: 8 }, { days: 0 }, { days: 1.5 }, { name: " " }, { name: "a\nb" }, { name: "a".repeat(49) }]) {
    await expect(as.action(tokens.issue, { ...args, ...extra })).rejects.toThrow();
  }
  const name = "🧪".repeat(48);
  const secret = await as.action(tokens.issue, { ...args, name });
  expect(secret).toMatch(TOKEN_PATTERN);
  const digest = await tokenDigest(secret);
  const stored = await t.run(ctx => ctx.db.query("api_tokens").unique());
  expect(stored).toMatchObject({ ownerId: userId, digest, name, expiresAt: stored!.createdAt + 7 * DAY, scope: "profile:read" });
  const list = await as.query(tokens.list, {});
  expect(list.tokens).toHaveLength(1);
  expect(Object.keys(list.tokens[0]!).sort()).toEqual(["createdAt", "expiresAt", "fingerprint", "id", "name", "scope"]);
  const jobs = await t.run(ctx => ctx.db.system.query("_scheduled_functions").collect());
  expect(JSON.stringify([stored, list, jobs])).not.toContain(secret);
  expect(JSON.stringify(list)).not.toContain(digest);
});

test("concurrent issue, owner isolation, lost response and replacement", async () => {
  const { t, as, userId } = await pilot();
  const other = await signUp(t, "other");
  const results = await Promise.allSettled([as.action(tokens.issue, args), as.action(tokens.issue, args)]);
  expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
  const { tokens: rows } = await as.query(tokens.list, {});
  expect(rows).toHaveLength(1);
  const id = rows[0]!.id;
  expect(await errorCode(t.mutation(tokens.revoke, { id }))).toBe("UNAUTHENTICATED");
  expect(await errorCode(other.as.mutation(tokens.revoke, { id }))).toBe("NOT_FOUND");
  expect((await other.as.query(tokens.list, {})).tokens).toEqual([]);
  for (const key of ["API_ACCESS_ENABLED", "API_OWNER_ID", "API_ISSUANCE_ENABLED"]) {
    const value = process.env[key];
    vi.stubEnv(key, "false");
    expect((await as.query(tokens.list, {})).tokens).toEqual(rows);
    expect(await errorCode(as.action(tokens.issue, args))).toBe("FORBIDDEN");
    vi.stubEnv(key, value);
  }
  vi.stubEnv("API_OWNER_ID", other.userId);
  vi.stubEnv("API_ACCESS_ENABLED", "false");
  await as.mutation(tokens.revoke, { id });
  await as.mutation(tokens.revoke, { id });
  expect(await errorCode(other.as.mutation(tokens.revoke, { id }))).toBe("NOT_FOUND");
  vi.stubEnv("API_OWNER_ID", userId);
  vi.stubEnv("API_ACCESS_ENABLED", "true");
  await as.action(tokens.issue, { ...args, days: 1 });
  expect((await as.query(tokens.list, {})).tokens).toHaveLength(2);
});

test("issuance quota and retained row cap survive rotation", async () => {
  const { t, identity } = await pilot();
  for (let i = 0; i < 11; i++) {
    const time = now + Math.floor(i / 3) * 3_601_000;
    vi.setSystemTime(time);
    const as = t.withIdentity({ ...identity, auth_time: time / 1000 });
    await as.action(tokens.issue, { ...args, name: "client-" + i });
    const rows = (await as.query(tokens.list, {})).tokens;
    expect(rows).toHaveLength(Math.min(10, i + 1));
    expect(rows[0]!.name).toBe("client-" + i);
    await as.mutation(tokens.revoke, { id: rows[0]!.id });
    if (i === 2) expect(await errorCode(as.action(tokens.issue, args))).toBe("RATE_LIMITED");
  }
});
