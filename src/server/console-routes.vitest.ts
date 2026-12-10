import { beforeEach, describe, expect, test, vi } from "vitest";
import { getFirebaseAdminAuth } from "../lib/firebase-admin/admin";
import { dispatchConsoleRequest } from "./console-routes";

vi.mock("../lib/firebase-admin/admin", () => ({ getFirebaseAdminAuth: vi.fn() }));

const auth = {
  verifyIdToken: vi.fn(),
  createSessionCookie: vi.fn(),
  verifySessionCookie: vi.fn(),
  createCustomToken: vi.fn(),
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getFirebaseAdminAuth).mockReturnValue(auth as unknown as ReturnType<typeof getFirebaseAdminAuth>);
});

test("unrelated paths fall through to the rest of the server", async () => {
  const response = await dispatchConsoleRequest(new Request("https://admin.example.test/api/admin/session/extra"));
  expect(response).toBeNull();
});

describe.each([
  { scope: "admin", claim: "admin", otherScope: "asgard", otherClaim: "god" },
  { scope: "asgard", claim: "god", otherScope: "admin", otherClaim: "admin" },
] as const)("$scope console", ({ scope, claim, otherScope, otherClaim }) => {
  const origin = `https://${scope}.example.test`;
  const sessionPath = `/api/${scope}/session`;
  const cookieName = `super-crush-${scope}-session`;
  const otherCookie = `super-crush-${otherScope}-session=other-session`;
  const owner = { uid: "verified-owner", email: "owner@example.test", [claim]: true };

  async function request(path: string, init?: RequestInit, hostname = origin): Promise<Response> {
    const response = await dispatchConsoleRequest(new Request(new URL(path, hostname), init));
    if (response === null) throw new Error(`No console handler for ${path}`);
    expect(response.headers.get("cache-control")).toBe("no-store");
    return response;
  }

  const handoff = { method: "POST", body: JSON.stringify({ idToken: "handoff-token" }) };

  test("rejects other hosts, foreign POST origins, and unsupported methods before verifying credentials", async () => {
    expect((await request(sessionPath, handoff, "https://example.test")).status).toBe(404);
    expect((await request(sessionPath, handoff, `https://${otherScope}.example.test`)).status).toBe(404);
    const foreign = { ...handoff, headers: { origin: "https://example.test" } };
    expect((await request(sessionPath, foreign)).status).toBe(403);
    expect((await request(`${sessionPath}/token`, foreign)).status).toBe(403);
    expect((await request(`${sessionPath}/token`)).status).toBe(405);
    expect(getFirebaseAdminAuth).not.toHaveBeenCalled();
  });

  test("only a revocation-checked ID token carrying the console claim can mint a session", async () => {
    expect((await request(sessionPath, { method: "POST", body: "{" })).status).toBe(400);
    expect((await request(sessionPath, { method: "POST", body: JSON.stringify({ idToken: 123 }) })).status).toBe(400);
    expect(auth.verifyIdToken).not.toHaveBeenCalled();

    auth.verifyIdToken.mockRejectedValueOnce(new Error("revoked"));
    const revoked = await request(sessionPath, handoff);
    expect(revoked.status).toBe(401);
    expect(revoked.headers.get("set-cookie")).toBeNull();

    auth.verifyIdToken.mockResolvedValueOnce({ uid: "other-console", [otherClaim]: true, [claim]: "true" });
    const unrelated = await request(sessionPath, handoff);
    expect(unrelated.status).toBe(403);
    expect(unrelated.headers.get("set-cookie")).toBeNull();
    expect(auth.createSessionCookie).not.toHaveBeenCalled();

    auth.verifyIdToken.mockResolvedValueOnce(owner);
    auth.createSessionCookie.mockResolvedValueOnce("cookie=value");
    const signedIn = await request(sessionPath, { ...handoff, headers: { origin } });
    expect(signedIn.status).toBe(200);
    expect(signedIn.headers.get("set-cookie")?.split("; ")).toEqual([
      `${cookieName}=cookie%3Dvalue`, "Path=/", "Max-Age=432000", "HttpOnly", "SameSite=Lax", "Domain=example.test", "Secure",
    ]);
    expect(auth.verifyIdToken).toHaveBeenLastCalledWith("handoff-token", true);
    expect(auth.createSessionCookie).toHaveBeenCalledExactlyOnceWith("handoff-token", { expiresIn: 432_000_000 });
  });

  test("trades only the correct session cookie for a token bound to the verified account", async () => {
    const tokenPath = `${sessionPath}/token`;
    const tokenRequest = { method: "POST", body: JSON.stringify({ uid: "untrusted-body-uid" }) };
    expect((await request(tokenPath, { ...tokenRequest, headers: { cookie: otherCookie } })).status).toBe(401);
    expect(auth.verifySessionCookie).not.toHaveBeenCalled();

    const headers = { cookie: `${otherCookie}; ${cookieName}=cookie%3Dvalue` };
    auth.verifySessionCookie.mockRejectedValueOnce(new Error("revoked"));
    expect((await request(tokenPath, { ...tokenRequest, headers })).status).toBe(401);
    auth.verifySessionCookie.mockResolvedValueOnce({ uid: "other-console", [otherClaim]: true });
    expect((await request(tokenPath, { ...tokenRequest, headers })).status).toBe(401);
    expect(auth.createCustomToken).not.toHaveBeenCalled();

    auth.verifySessionCookie.mockResolvedValue(owner);
    auth.createCustomToken.mockResolvedValueOnce("custom-token");
    const who = await request(sessionPath, { headers });
    expect(who.status).toBe(200);
    await expect(who.json()).resolves.toEqual({ uid: owner.uid, email: owner.email });
    const token = await request(tokenPath, { ...tokenRequest, headers });
    expect(token.status).toBe(200);
    await expect(token.json()).resolves.toEqual({ customToken: "custom-token" });
    expect(auth.verifySessionCookie.mock.calls).toEqual(Array.from({ length: 4 }, () => ["cookie=value", true]));
    expect(auth.createCustomToken).toHaveBeenCalledExactlyOnceWith(owner.uid);

    const signOut = await request(sessionPath, { method: "DELETE" });
    expect(signOut.status).toBe(200);
    expect(signOut.headers.get("set-cookie")?.split("; ")).toEqual([
      `${cookieName}=`, "Path=/", "Max-Age=0", "HttpOnly", "SameSite=Lax", "Domain=example.test", "Secure",
    ]);
  });
});
