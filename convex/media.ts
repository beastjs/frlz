import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalQuery, mutation } from "./_generated/server";
import { requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { servableImageKey } from "./media/assets";
import { r2Configured, signImageUpload } from "./media/r2";
import { thumbnailNeedsToken } from "./live/thumbnails";
import { isPostImageToken } from "./media/tokens";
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

/** What /img/<assetId> may serve: the R2 key, and whether shared caches may keep the redirect. */
export type ServableImage = { key: string; cache: "public" | "private" };

/**
 * For the /img/<assetId> route: the image it may serve, or null (a 404). An avatar or
 * cover (an image on no post) is public, and so is a public broadcast's thumbnail; a
 * restricted broadcast's thumbnail needs its token `t`. An image attached to a post needs the post's
 * token `t` (media/tokens.ts), and stops serving once the post is deleted or removed.
 * Takes any strings because they come from the URL.
 */
export const servableImage = internalQuery({
  args: { assetId: v.string(), token: v.union(v.string(), v.null()) },
  handler: async (ctx, args): Promise<ServableImage | null> => {
    const assetId = ctx.db.normalizeId("media_assets", args.assetId);
    if (assetId === null) return null;
    const key = servableImageKey(await ctx.db.get("media_assets", assetId));
    if (key === null) return null;
    const attachment = await ctx.db
      .query("post_media")
      .withIndex("by_asset", (q) => q.eq("assetId", assetId))
      .first();
    if (attachment === null) {
      // A restricted broadcast's thumbnail (live/thumbnails.ts) needs its token too.
      if (!(await thumbnailNeedsToken(ctx, assetId))) return { key, cache: "public" };
      return (await isPostImageToken(assetId, args.token)) ? { key, cache: "private" } : null;
    }
    const post = await ctx.db.get("posts", attachment.postId);
    if (post === null || post.deletedAt !== undefined || post.status === "removed") return null;
    if (!(await isPostImageToken(assetId, args.token))) return null;
    return { key, cache: "private" };
  },
});
