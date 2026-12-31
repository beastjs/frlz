import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import { pilot, pilotClock, restorePilot } from "./fixtures.testing";
import { signUp } from "../test/helpers.testing";
import { tokenDigest } from "./policy";
import { inspectRequest } from "./http";

beforeEach(pilotClock);
afterEach(restorePilot);
const path = "/api/v1/me";
const grant = { name: "Desktop", days: 1 };
const auth = (secret: string) => ({ headers: { Authorization: "Bearer " + secret } });

async function issued() {
  const result = await pilot();
  const secret = await result.as.action(api.apiTokens.issue, grant);
  const token = (await result.as.query(api.apiTokens.list, {})).tokens[0]!;
  return { ...result, secret, token, get: () => result.t.fetch(path, auth(secret)) };
}

test("GET returns only the current owner projection, no write or alternate routes", async () => {
  const { get, t, userId, as, secret } = await issued();
  const response = await get();
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(await response.json()).toEqual({ userId, username: "pilot", displayName: "pilot" });
  await t.run(async ctx => {
    const profile = await ctx.db.query("profiles").unique();
    await ctx.db.patch("profiles", profile!._id, { username: "renamed", usernameLower: "renamed" });
  });
  const other = await signUp(t, "alternate");
  await other.as.mutation(api.users.updateMe, { displayName: "pilot" });
  expect((await other.as.query(api.apiTokens.list, {})).issue).toBe(false);
  expect(await (await other.as.fetch(path, auth(secret))).json()).toMatchObject({ userId, username: "renamed" });
  expect((await as.fetch(path)).status).toBe(401);
  for (const endpoint of [path, "/api/v1/posts", "/api/v1/tokens"]) {
    expect((await t.fetch(endpoint, { method: "POST", ...auth(secret) })).status).toBe(404);
  }
  expect((await t.fetch(path + "/", auth(secret))).status).toBe(404);
  expect((await t.run(ctx => ctx.db.query("posts").first()))).toBeNull();
});

test("invalid, missing and conflicting credentials are indistinguishable and never logged", async () => {
  const logs = (["error", "warn", "log", "info", "debug"] as const).map(key => vi.spyOn(console, key).mockImplementation(() => {}));
  const { t, as, token, secret, get } = await issued();
  const marker = "sc1_" + "a".repeat(64);
  expect((await get()).status).toBe(200);
  const duplicate = new Headers(auth(secret).headers);
  duplicate.append("Authorization", "Bearer " + secret);
  const failures = [
    {}, auth(marker), auth("jwt.payload.signature"), auth(secret + "x"), auth(await tokenDigest(secret)),
    { headers: duplicate }, { headers: { ...auth(secret).headers, "x-api-key": marker } },
  ];
  const replies = new Set<string>();
  for (const init of failures) {
    const res = await t.fetch(path, init);
    expect(res.status).toBe(401);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    replies.add(await res.text());
  }
  await as.mutation(api.apiTokens.revoke, { id: token.id });
  const revoked = await get();
  expect(revoked.status).toBe(401);
  replies.add(await revoked.text());
  expect(replies.size).toBe(1);
  const output = JSON.stringify([logs.map(log => log.mock.calls), [...replies]]);
  for (const sensitive of [secret, marker, await tokenDigest(secret)]) expect(output).not.toContain(sensitive);
});

test("reject query strings, GET bodies, oversized headers and insecure transport", async () => {
  const { secret, t } = await issued();
  expect((await t.fetch(path + "?token=bad", auth(secret))).status).toBe(400);
  for (const [key, value] of [["content-length", "1"], ["transfer-encoding", "chunked"]] as const) {
    expect((await t.fetch(path, { headers: { ...auth(secret).headers, [key]: value } })).status).toBe(413);
  }
  const req = new Request("https://test.invalid", auth(secret));
  const length = 8192 - "authorization".length - auth(secret).headers.Authorization.length - 1;
  req.headers.set("x", "b".repeat(length));
  expect(inspectRequest(req)).toEqual({ secret });
  req.headers.set("x", "b".repeat(length + 1));
  expect(inspectRequest(req)).toEqual({ status: 400 });
  expect(inspectRequest(new Request("http://test.invalid", auth(secret)))).toEqual({ status: 400 });
  const body = new Request("https://test.invalid", { method: "POST", body: "hidden" });
  Object.defineProperty(body, "method", { value: "GET" });
  expect(inspectRequest(body)).toEqual({ status: 413 });
});

test("check gates, deployment, scope and expiry on every request", async () => {
  const { get, userId, token, t } = await issued();
  vi.stubEnv("API_ISSUANCE_ENABLED", "false");
  expect((await get()).status).toBe(200);
  vi.stubEnv("API_ACCESS_ENABLED", "false");
  expect((await get()).status).toBe(401);
  vi.stubEnv("API_ACCESS_ENABLED", "true");
  vi.stubEnv("API_OWNER_ID", "wrong");
  expect((await get()).status).toBe(401);
  vi.stubEnv("API_OWNER_ID", userId);
  vi.stubEnv("CONVEX_CLOUD_URL", "https://other-test.convex.cloud");
  expect((await get()).status).toBe(401);
  vi.stubEnv("CONVEX_CLOUD_URL", "https://pilot-test.convex.cloud");
  vi.setSystemTime(token.expiresAt - 100);
  expect((await get()).status).toBe(200);
  vi.setSystemTime(token.expiresAt);
  expect((await get()).status).toBe(401);
  expect(await t.run(ctx => ctx.db.get("api_tokens", token.id))).not.toBeNull();
});

test("inactive owners fail even before purge or after reinstatement", async () => {
  const { t, userId, as, get } = await issued();
  const admin = await signUp(t, "siteadmin", { role: "admin" });
  await admin.as.mutation(api.admin.suspend, { userId, reason: "Testing suspension" });
  expect((await get()).status).toBe(401);
  await admin.as.mutation(api.admin.unsuspend, { userId });
  expect((await get()).status).toBe(401);
  const replacement = await as.action(api.apiTokens.issue, grant);
  await as.mutation(api.users.requestDeletion, { username: "pilot" });
  expect((await t.fetch(path, auth(replacement))).status).toBe(401);
});

test("owner status and profile are checked independently of token cleanup", async () => {
  const { t, get, userId } = await issued();
  for (const status of ["suspended", "deleted"] as const) {
    await t.run(ctx => ctx.db.patch("users", userId, { status }));
    expect((await get()).status).toBe(401);
  }
  await t.run(async ctx => {
    await ctx.db.patch("users", userId, { status: "active" });
    const profile = await ctx.db.query("profiles").unique();
    await ctx.db.delete("profiles", profile!._id);
  });
  expect((await get()).status).toBe(401);
  await t.run(ctx => ctx.db.delete("users", userId));
  expect((await get()).status).toBe(401);
});

test("per-token and owner quotas persist across rotation and recover", async () => {
  const { t, get, as, token } = await issued();
  for (let i = 0; i < 10; i++) expect((await get()).status).toBe(200);
  const limited = await get();
  expect(limited.status).toBe(429);
  expect(Number(limited.headers.get("Retry-After"))).toBeGreaterThan(0);
  await as.mutation(api.apiTokens.revoke, { id: token.id });
  const next = auth(await as.action(api.apiTokens.issue, grant));
  for (let i = 0; i < 5; i++) expect((await t.fetch(path, next)).status).toBe(200);
  expect((await t.fetch(path, next)).status).toBe(429);
  vi.advanceTimersByTime(61_000);
  expect((await t.fetch(path, next)).status).toBe(200);
});

test("invalid attempts consume fixed buckets and aggregate cap also limits valid requests", async () => {
  const { t, get } = await issued();
  for (let i = 0; i < 119; i++) {
    const res = await t.fetch(path, auth("sc1_" + i.toString(16).padStart(64, "0")));
    expect(res.status).toBe(i < 30 ? 401 : 429);
  }
  expect((await get()).status).toBe(200);
  expect((await get()).status).toBe(429);
  vi.advanceTimersByTime(61_000);
  expect((await get()).status).toBe(200);
});
