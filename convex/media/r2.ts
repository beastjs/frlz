// Cloudflare R2 through the @convex-dev/r2 component. Credentials come from the
// deployment's R2_BUCKET, R2_ENDPOINT, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY.
// Every URL here is signed locally (no request to R2), so queries and mutations can
// call these.
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { R2 } from "@convex-dev/r2";
import { components } from "../_generated/api";
import type { ImageContentType } from "./rules";

const ENV_NAMES = ["R2_BUCKET", "R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"] as const;

/** How long the browser has to start its PUT. */
const UPLOAD_URL_TTL_S = 10 * 60;
/** R2's longest signed-URL lifetime (7 days). */
const READ_URL_TTL_S = 7 * 24 * 60 * 60;
const DAY_MS = 24 * 60 * 60 * 1000;

let cached: { config: string; r2: R2 } | null = null;

/** True when all four R2 variables are set on this deployment. */
export function r2Configured(): boolean {
  return ENV_NAMES.every((name) => (process.env[name] ?? "") !== "");
}

function r2(): R2 {
  const config = ENV_NAMES.map((name) => process.env[name] ?? "").join("\n");
  if (cached?.config !== config) cached = { config, r2: new R2(components.r2) };
  return cached.r2;
}

/**
 * A PUT URL for one image. Content-Type and Content-Length are signed, so R2 refuses an
 * upload of any other type or size than the one createImageUploadUrl checked.
 */
export async function signImageUpload(key: string, contentType: ImageContentType, size: number): Promise<string> {
  const { client, config } = r2();
  return await getSignedUrl(
    client,
    new PutObjectCommand({ Bucket: config.bucket, Key: key, ContentType: contentType, ContentLength: size }),
    { expiresIn: UPLOAD_URL_TTL_S, signableHeaders: new Set(["content-type", "content-length"]) },
  );
}

/**
 * A GET URL for `key`, or null when R2 is not configured. Signed as of the start of the
 * current UTC day, so it stays the same all day (browsers cache the image and a profile
 * update does not reload it) and is valid for at least six more days.
 */
export async function signedImageUrl(key: string): Promise<string | null> {
  if (!r2Configured()) return null;
  const { client, config } = r2();
  const signingDate = new Date(Math.floor(Date.now() / DAY_MS) * DAY_MS);
  return await getSignedUrl(client, new GetObjectCommand({ Bucket: config.bucket, Key: key }), {
    expiresIn: READ_URL_TTL_S,
    signingDate,
  });
}
