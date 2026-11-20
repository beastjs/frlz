// Using media_assets from other domains: profiles (avatar, cover) now, posts later.
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { fail } from "../lib/errors";
import { signedImageUrl } from "./r2";

/**
 * The caller's own uploaded, confirmed image, for attaching to something they own.
 * `NOT_FOUND` when it is gone, `FORBIDDEN` when someone else uploaded it, `VALIDATION`
 * when it is not an image or its upload was never confirmed.
 */
export async function requireOwnReadyImage(
  ctx: QueryCtx,
  ownerId: Id<"users">,
  assetId: Id<"media_assets">,
): Promise<Doc<"media_assets">> {
  const asset = await ctx.db.get("media_assets", assetId);
  if (asset === null) return fail("NOT_FOUND");
  if (asset.ownerId !== ownerId) return fail("FORBIDDEN");
  if (asset.kind !== "image") return fail("VALIDATION", "Choose an image.");
  if (asset.status !== "ready" || asset.r2Key === undefined) return fail("VALIDATION", "That upload didn't finish. Try again.");
  return asset;
}

/** A URL for a ready image, resolved now (signed URLs expire, so they are never stored). Null otherwise. */
export async function imageUrl(ctx: QueryCtx, assetId: Id<"media_assets"> | undefined): Promise<string | null> {
  if (assetId === undefined) return null;
  const asset = await ctx.db.get("media_assets", assetId);
  if (asset === null || asset.kind !== "image" || asset.status !== "ready" || asset.r2Key === undefined) return null;
  return await signedImageUrl(asset.r2Key);
}
