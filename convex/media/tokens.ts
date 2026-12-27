// Capability tokens for post images. An avatar or cover is public: /img/<assetId>. An
// image attached to a post is served only as /img/<assetId>?t=<token>, where token =
// HMAC-SHA256(IMAGE_URL_SECRET, assetId) in hex, and queries hand that URL only to
// viewers `canViewPost` lets see the post. So the URL is the permission, and an asset id
// alone (in a feed row, a log, a guess) opens nothing.
//
// Tokens never expire: a URL someone copied while they could see the post keeps working
// after it goes followers-only (until it is deleted or removed, which /img/ checks on
// every request). Acceptable for the MVP; rotating IMAGE_URL_SECRET invalidates every
// post image URL at once.
//
// An "Only you" post is stricter, since its author can share it with someone and stop
// again: its images open only at /img/<assetId>?t=<token>&v=<userId>, where the token
// covers who the URL was made for (`ImageReader`), and /img/ asks each time whether that
// person may still see the post. The URLs above stop working for it.
//
// IMAGE_URL_SECRET is a Convex deployment env var (`bunx convex env set`). Without it,
// post images have no URL and /img/ refuses them: closed, never open.

import type { Id } from "../_generated/dataModel";

const encoder = new TextEncoder();

function secret(): string | null {
  const value = process.env.IMAGE_URL_SECRET ?? "";
  return value === "" ? null : value;
}

async function hmacHex(key: string, message: string): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey("raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(message)));
  return Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The token for `assetId`, or null when IMAGE_URL_SECRET is not set. */
export async function postImageToken(assetId: string): Promise<string | null> {
  const key = secret();
  return key === null ? null : await hmacHex(key, assetId);
}

/**
 * Who an "Only you" image URL was made for, and as what: a `viewer` of the post, or
 * `staff` reading a report about it (admin.ts). Being staff is no way in as a viewer, and
 * the other way round.
 */
export type ImageReader = { userId: Id<"users">; as: "viewer" | "staff" };

/** The token for `assetId` that only works for `reader`, or null when IMAGE_URL_SECRET is not set. */
export async function readerImageToken(assetId: Id<"media_assets">, reader: ImageReader): Promise<string | null> {
  const key = secret();
  return key === null ? null : await hmacHex(key, `${assetId}:${reader.userId}:${reader.as}`);
}

/** Compares in time that depends only on the length, not on where the strings differ. */
function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

/** Whether `token` is `assetId`'s. False without IMAGE_URL_SECRET. */
export async function isPostImageToken(assetId: string, token: string | null): Promise<boolean> {
  if (token === null || token === "") return false;
  const expected = await postImageToken(assetId);
  return expected !== null && constantTimeEqual(expected, token);
}

/** What `token` lets `userId` open `assetId` as, or null when it isn't theirs. */
export async function imageReaderOf(assetId: Id<"media_assets">, userId: Id<"users">, token: string | null): Promise<ImageReader | null> {
  if (token === null || token === "") return null;
  for (const as of ["viewer", "staff"] as const) {
    const expected = await readerImageToken(assetId, { userId, as });
    if (expected !== null && constantTimeEqual(expected, token)) return { userId, as };
  }
  return null;
}
