import type { UserIdentity } from "convex/server";
import { decodeJwt } from "jose/jwt/decode";
import type { ActionCtx } from "../_generated/server";
import { env } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";

export const DAY = 86_400_000;
export const RETENTION = 7 * DAY;
export const ROW_CAP = 10;
export const TOKEN_PATTERN = /^sc1_[a-f0-9]{64}$/;

export function configured() {
  return env.API_ACCESS_ENABLED === "true" &&
    (env.API_ISSUANCE_ENABLED === "true" || env.API_ISSUANCE_ENABLED === "false") &&
    !!env.API_OWNER_ID &&
    /^https:\/\/[a-z0-9-]+\.convex\.cloud$/.test(env.CONVEX_CLOUD_URL ?? "");
}

// Compare only against an ID read from the deployment's users table.
export function accessFor(userId: Id<"users">) {
  const enabled = configured() && env.API_OWNER_ID === userId;
  return { enabled, issue: enabled && env.API_ISSUANCE_ENABLED === "true" };
}

export function freshGoogle(identity: Record<string, unknown>) {
  const provider = identity.firebase;
  if (!provider || typeof provider !== "object" || !("sign_in_provider" in provider)
    || provider.sign_in_provider !== "google.com") return false;
  const time = identity.auth_time;
  if (typeof time !== "number" || !Number.isSafeInteger(time)) return false;
  const age = Date.now() - time * 1000;
  return age >= 0 && age <= 300_000;
}

// Convex authenticates the Firebase JWT, but OIDC's standard auth_time can be
// absent from getUserIdentity(). Only inspect the same verified request in
// this function. Never take a JWT or freshness proof from function arguments.
export async function recentGoogleRequest(
  meta: Pick<ActionCtx["meta"], "getRequestMetadata">,
  identity: Pick<UserIdentity, "issuer" | "subject">,
) {
  const project = process.env.FIREBASE_PROJECT_ID;
  if (!project || !identity.subject || identity.issuer !== `https://securetoken.google.com/${project}`) return false;
  try {
    const { authToken } = await meta.getRequestMetadata();
    if (!authToken) return false;
    const claims = decodeJwt(authToken);
    return claims.iss === identity.issuer && claims.sub === identity.subject &&
      claims.aud === project && freshGoogle(claims);
  } catch {
    return false;
  }
}

export function active(token: Doc<"api_tokens">, now: number) {
  return token.revokedAt === undefined && token.expiresAt > now;
}

export function hex(bytes: Uint8Array) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function tokenDigest(secret: string) {
  const input = new TextEncoder().encode(`supercrush/v1\0${env.CONVEX_CLOUD_URL}\0${secret}`);
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", input)));
}
