import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalQuery, mutation } from "./_generated/server";
import { requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { servableImageKey } from "./media/assets";
import { r2Configured, signImageUpload } from "./media/r2";
import { isImageContentType, validateImageFile } from "./media/rules";

/**
 * Step 1 of an image upload: checks the type and size, records a `pending` asset, and
 * returns a short-lived URL the browser PUTs the file to (R2 holds it to that exact
 * type and size). Step 2 is `confirmImageUpload`.
 */
export const createImageUploadUrl = mutation({
  args: { contentType: v.string(), size: v.number() },
  handler: async (ctx, args): Promise<{ assetId: Id<"media_assets">; uploadUrl: string }> => {
    const user = await requireUser(ctx);
    const problem = validateImageFile(args);
    if (problem !== null || !isImageContentType(args.contentType)) return fail("VALIDATION", problem ?? undefined);
    // An operator problem, not the caller's: surfaces as a generic server error.
    if (!r2Configured()) throw new Error("Image uploads are not configured: set the R2_* environment variables.");

    const r2Key = `images/${crypto.randomUUID()}`;
    const uploadUrl = await signImageUpload(r2Key, args.contentType, args.size);
    const assetId = await ctx.db.insert("media_assets", {
      ownerId: user._id,
      kind: "image",
      status: "pending",
      r2Key,
      contentType: args.contentType,
      size: args.size,
      createdAt: Date.now(),
    });
    return { assetId, uploadUrl };
  },
});

/**
 * Step 2: the browser's PUT finished, so the image is `ready` to attach (for example
 * `users.updateMe({ avatarAssetId })`). Only the uploader may confirm; repeating it is
 * harmless.
 */
export const confirmImageUpload = mutation({
  args: { assetId: v.id("media_assets") },
  handler: async (ctx, args): Promise<{ assetId: Id<"media_assets"> }> => {
    const user = await requireUser(ctx);
    const asset = await ctx.db.get("media_assets", args.assetId);
    if (asset === null) return fail("NOT_FOUND");
    if (asset.ownerId !== user._id) return fail("FORBIDDEN");
    if (asset.kind !== "image" || asset.status === "failed") return fail("VALIDATION");
    if (asset.status === "pending") await ctx.db.patch("media_assets", asset._id, { status: "ready" });
    return { assetId: asset._id };
  },
});

/**
 * For the /img/<assetId> route: the R2 key of a ready image, or null. Takes any string
 * because it comes from a URL path.
 */
export const servableImage = internalQuery({
  args: { assetId: v.string() },
  handler: async (ctx, args): Promise<string | null> => {
    const assetId = ctx.db.normalizeId("media_assets", args.assetId);
    if (assetId === null) return null;
    return servableImageKey(await ctx.db.get("media_assets", assetId));
  },
});
