import { vi } from "vitest";
import { setup, signUp, type Test } from "../test/helpers.testing";
import type { Id } from "../_generated/dataModel";
import { DAY, RETENTION } from "./policy";

export function seedToken(t: Test, ownerId: Id<"users">, expiresAt = Date.now() + DAY) {
  return t.run(ctx => ctx.db.insert("api_tokens", {
    ownerId, digest: "fixture-" + ownerId, scope: "profile:read", name: "Fixture", fingerprint: "fixture",
    createdAt: expiresAt - DAY, expiresAt, cleanupAt: expiresAt + RETENTION,
  }));
}

export const now = Date.UTC(2026, 11, 30, 12);
export function pilotClock() {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.stubEnv("CONVEX_CLOUD_URL", "https://pilot-test.convex.cloud");
  vi.stubEnv("FIREBASE_PROJECT_ID", "pilot-fixture");
  vi.stubEnv("API_ACCESS_ENABLED", "true");
  vi.stubEnv("API_ISSUANCE_ENABLED", "true");
}

export function restorePilot() {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
}

export async function pilot() {
  const t = setup();
  const owner = await signUp(t, "pilot");
  vi.stubEnv("API_OWNER_ID", owner.userId);
  const identity = {
    issuer: "https://securetoken.google.com/pilot-fixture",
    aud: "pilot-fixture",
    tokenIdentifier: "firebase|uid-pilot",
    subject: "uid-pilot",
    auth_time: now / 1000,
    firebase: { sign_in_provider: "google.com" },
  };
  return { t, userId: owner.userId, identity, as: t.withIdentity(identity) };
}
