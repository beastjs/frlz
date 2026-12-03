// Cloudflare R2 through the @convex-dev/r2 component. Credentials come from the
// deployment's R2_BUCKET, R2_ENDPOINT, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY.
// URLs are signed locally (no request to R2). Signed URLs expire, so queries never
// return one: they return the stable /img/<assetId> route (media/serve.ts).
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { R2 } from "@convex-dev/r2";
import { components } from "../_generated/api";
import type { MutationCtx } from "../_generated/server";
import type { ImageContentType } from "./rules";

const ENV_NAMES = ["R2_BUCKET", "R2_ENDPOINT", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"] as const;

/** How long the browser has to start its PUT. */
export const IMAGE_UPLOAD_TTL_MS = 10 * 60_000;
/** How long the URL /img/<assetId> redirects to stays valid. */
const READ_URL_TTL_S = 60 * 60;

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
    { expiresIn: IMAGE_UPLOAD_TTL_MS / 1000, signableHeaders: new Set(["content-type", "content-length"]) },
  );
}

/** A short-lived GET URL for `key`. A fixed signing time lets the browser reuse the same URL. */
export async function signImageRead(key: string, signingDate?: Date): Promise<string> {
  const { client, config } = r2();
  return await getSignedUrl(client, new GetObjectCommand({ Bucket: config.bucket, Key: key }), {
    expiresIn: READ_URL_TTL_S,
    signingDate,
  });
}

export async function deleteImageObject(key: string): Promise<void> {
  const { client, config } = r2();
  await client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: key }));
}

export const chatImageStorage = {
  async put(key: string, file: Blob, contentType: ImageContentType): Promise<void> {
    const { client, config } = r2();
    await client.send(new PutObjectCommand({
      Bucket: config.bucket,
      Key: key,
      Body: new Uint8Array(await file.arrayBuffer()),
      ContentType: contentType,
      CacheControl: "private, no-store",
    }));
  },
  async read(key: string): Promise<Blob | null> {
    const response = await fetch(await signImageRead(key));
    if (response.status === 404) return null;
    if (!response.ok) throw new Error("Could not read the chat image from R2.");
    return response.blob();
  },
};

export async function queueChatImageDeletion(ctx: MutationCtx, key: string): Promise<void> {
  await r2().deleteObject(ctx, key);
}
