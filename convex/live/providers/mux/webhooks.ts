// Mux webhook verification with Web Crypto only (S15): no SDK and no "use node", so
// convex/http.ts (Task 14) can import it into an HTTP action.
//
// The `mux-signature` header is `t=<unix seconds>,v1=<hex HMAC-SHA256>` where the HMAC
// is keyed with MUX_WEBHOOK_SECRET over `"<t>.<raw body>"`. Several `v1` entries may be
// present (secret rotation); any match passes. Timestamps more than
// MUX_WEBHOOK_TOLERANCE_SECONDS from now are rejected.
import type { WebhookEvent } from "../types";
import { MUX_WEBHOOK_TOLERANCE_SECONDS } from "./types";

/** The signature is missing, malformed, wrong or stale: answer 401 and store nothing. */
export class WebhookSignatureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebhookSignatureError";
  }
}

/** Signed correctly but not a Mux event we can read: answer 400. */
export class WebhookPayloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebhookPayloadError";
  }
}

const encoder = new TextEncoder();

function parseHeader(header: string): { timestamp: number; signatures: string[] } {
  let timestamp = Number.NaN;
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (key === "t" && /^\d+$/.test(value)) timestamp = Number(value);
    else if (key === "v1" && /^[0-9a-f]+$/i.test(value) && value.length % 2 === 0) signatures.push(value.toLowerCase());
  }
  if (!Number.isFinite(timestamp)) throw new WebhookSignatureError("mux-signature has no timestamp");
  if (signatures.length === 0) throw new WebhookSignatureError("mux-signature has no v1 signature");
  return { timestamp, signatures };
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

/**
 * Throws WebhookSignatureError unless `header` signs `body` with `secret` within the
 * tolerance. `subtle.verify` compares in constant time.
 */
export async function verifyMuxSignature(
  header: string | null,
  body: string,
  secret: string,
  nowMs: number = Date.now(),
): Promise<void> {
  if (secret === "") throw new WebhookSignatureError("MUX_WEBHOOK_SECRET is not set");
  if (header === null || header === "") throw new WebhookSignatureError("missing mux-signature header");
  const { timestamp, signatures } = parseHeader(header);
  if (Math.abs(nowMs / 1000 - timestamp) > MUX_WEBHOOK_TOLERANCE_SECONDS) {
    throw new WebhookSignatureError("mux-signature timestamp is outside the tolerance");
  }
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "verify",
  ]);
  const signed = encoder.encode(`${timestamp}.${body}`);
  for (const signature of signatures) {
    if (await crypto.subtle.verify("HMAC", key, hexToBytes(signature), signed)) return;
  }
  throw new WebhookSignatureError("no mux-signature matches the body");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The event in a verified body. Throws WebhookPayloadError when it isn't one. */
export function parseMuxEvent(body: string): WebhookEvent {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new WebhookPayloadError("body is not JSON");
  }
  if (!isRecord(parsed)) throw new WebhookPayloadError("body is not an object");
  const { id, type, created_at: createdAtRaw, data } = parsed;
  if (typeof id !== "string" || id === "") throw new WebhookPayloadError("event has no id");
  if (typeof type !== "string" || type === "") throw new WebhookPayloadError("event has no type");
  const createdAt = typeof createdAtRaw === "string" ? Date.parse(createdAtRaw) : Number.NaN;
  if (!Number.isFinite(createdAt)) throw new WebhookPayloadError("event has no created_at");
  const object = isRecord(data) ? data : {};
  const objectId = typeof object.id === "string" ? object.id : undefined;
  return { id, type, createdAt, objectId, data: object, raw: parsed };
}

/** Verify, then parse: the whole check Task 14's `/webhooks/mux` route runs first. */
export async function verifyMuxWebhook(
  headers: Headers,
  body: string,
  secret: string,
  nowMs: number = Date.now(),
): Promise<WebhookEvent> {
  await verifyMuxSignature(headers.get("mux-signature"), body, secret, nowMs);
  return parseMuxEvent(body);
}
