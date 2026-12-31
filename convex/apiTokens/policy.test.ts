import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { pilot, pilotClock, restorePilot } from "./fixtures.testing";
import { accessFor, tokenDigest, freshGoogle, recentGoogleRequest } from "./policy";
import { signUp } from "../test/helpers.testing";

beforeEach(pilotClock);
afterEach(restorePilot);

test("OIDC can omit auth_time from the identity while the verified Firebase request includes it", async () => {
  const { as, identity } = await pilot();
  const projected = { issuer: identity.issuer, subject: identity.subject, firebase: identity.firebase };
  expect(freshGoogle(projected)).toBe(false);
  await as.run(async ctx => {
    expect(await recentGoogleRequest(ctx.meta, projected)).toBe(true);
    expect(await recentGoogleRequest(ctx.meta, { ...projected, subject: "different" })).toBe(false);
    expect(await recentGoogleRequest(ctx.meta, { ...projected, issuer: "https://other.invalid" })).toBe(false);
    vi.stubEnv("FIREBASE_PROJECT_ID", "different");
    expect(await recentGoogleRequest(ctx.meta, projected)).toBe(false);
  });
});

test("even a fresh-looking identity cannot replace missing or unreadable verified request metadata", async () => {
  const { identity } = await pilot();
  for (const authToken of [null, "", "malformed", "a.invalid.b"]) {
    const meta = { getRequestMetadata: async () => ({
      authToken, ip: null, userAgent: null, requestId: "test", scheduledFunctionId: null,
    }) };
    expect(await recentGoogleRequest(meta, identity)).toBe(false);
  }
  expect(await recentGoogleRequest({ getRequestMetadata: async () => { throw Error("unavailable"); } }, identity)).toBe(false);
});

test("only explicit switches and the designated user ID enable access", async () => {
  const { t, userId } = await pilot();
  const other = await signUp(t, "staff", { role: "admin" });
  expect(accessFor(other.userId)).toEqual({ enabled: false, issue: false });
  expect(accessFor(userId)).toEqual({ enabled: true, issue: true });
  vi.stubEnv("API_ISSUANCE_ENABLED", "false");
  expect(accessFor(userId)).toEqual({ enabled: true, issue: false });
  vi.stubEnv("API_ISSUANCE_ENABLED", "true");
  for (const key of ["API_ACCESS_ENABLED", "API_ISSUANCE_ENABLED", "API_OWNER_ID", "CONVEX_CLOUD_URL"]) {
    const value = process.env[key];
    for (const invalid of [undefined, "", "TRUE", "invalid"]) {
      vi.stubEnv(key, invalid);
      expect(accessFor(userId)).toEqual({ enabled: false, issue: false });
    }
    vi.stubEnv(key, value);
  }
});

test("digest binds the complete credential to the deployment", async () => {
  const digest = await tokenDigest("synthetic");
  expect(digest).toMatch(/^[a-f0-9]{64}$/);
  expect(await tokenDigest("synthetic2")).not.toBe(digest);
  vi.stubEnv("CONVEX_CLOUD_URL", "https://second-test.convex.cloud");
  expect(await tokenDigest("synthetic")).not.toBe(digest);
});

test("Google authentication uses seconds and rejects stale, future and invalid claims", async () => {
  const { identity } = await pilot();
  const seconds = identity.auth_time;
  expect(freshGoogle({ ...identity, auth_time: seconds - 300 })).toBe(true);
  for (const auth_time of [seconds - 301, seconds + 1, seconds + 0.5, seconds * 1000, "recent", null]) {
    expect(freshGoogle({ ...identity, auth_time })).toBe(false);
  }
  expect(freshGoogle({ auth_time: seconds })).toBe(false);
  expect(freshGoogle({ firebase: identity.firebase })).toBe(false);
  expect(freshGoogle({ ...identity, firebase: { sign_in_provider: "password" } })).toBe(false);
});
