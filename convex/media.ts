import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action, internalQuery, mutation } from "./_generated/server";
import { requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { enforceRateLimit } from "./lib/rateLimits";
import { canViewPost } from "./lib/visibility";
import { servableImageKey } from "./media/assets";
import { r2Configured, signImageUpload } from "./media/r2";
import { isPublicImage } from "./media/publicImage";
import { imageReaderOf, isPostImageToken } from "./media/tokens";
import { canReadPost } from "./posts/access";
import { requireMuxApi } from "./live/providers/mux/config";
import { isAllowedOrigin, isImageContentType, parseAppOrigins, validateImageFile, validateVideoFile } from "./media/rules";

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

    await enforceRateLimit(ctx, "uploadUrl", user._id);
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

/** What /img/<assetId> may serve: the R2 key, and who may cache the redirect. */
export type ServableImage = { key: string; cache: "public" | "private" | "none" };

/**
 * For the /img/<assetId> route: the image it may serve, or null (a 404). An avatar or
 * cover (an image on no post) is public, and so is a public broadcast's thumbnail; a
 * restricted broadcast's thumbnail needs its token `t`. An image attached to a post needs the post's
 * token `t` (media/tokens.ts), or a public post's share URL with current anonymous access.
 * An "Only you" post's image needs a token made for `viewer`, who must still be allowed
 * to see the post (or be staff, for a URL from a report).
 * Takes any strings because they come from the URL.
 */
export const servableImage = internalQuery({
  args: { assetId: v.string(), token: v.union(v.string(), v.null()), viewer: v.optional(v.union(v.string(), v.null())), share: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<ServableImage | null> => {
    const assetId = ctx.db.normalizeId("media_assets", args.assetId);
    if (assetId === null) return null;
    const asset = await ctx.db.get("media_assets", assetId);
    if (asset === null) return null;
    const owner = await ctx.db.get("users", asset.ownerId);
    if (owner === null || owner.status === "deleted") return null;
    const key = servableImageKey(asset);
    if (key === null) return null;
    // An avatar or cover, or a public broadcast's thumbnail: anyone (media/publicImage.ts,
    // the one rule chat's copied avatar IDs also use).
    if (await isPublicImage(ctx, assetId)) return { key, cache: "public" };
    const attachment = await ctx.db
      .query("post_media")
      .withIndex("by_asset", (q) => q.eq("assetId", assetId))
      .first();
    if (attachment === null) {
      // A restricted broadcast's thumbnail (live/thumbnails.ts) needs its token.
      return (await isPostImageToken(assetId, args.token)) ? { key, cache: "private" } : null;
    }
    const post = await ctx.db.get("posts", attachment.postId);
    if (post === null || post.deletedAt !== undefined || post.status === "removed") return null;
    if (args.share) return await canViewPost(ctx, null, post) ? { key, cache: "private" } : null;
    const viewerId = ctx.db.normalizeId("users", args.viewer ?? "");
    if (viewerId !== null) {
      const [reader, viewer] = await Promise.all([imageReaderOf(assetId, viewerId, args.token), ctx.db.get("users", viewerId)]);
      if (reader === null || viewer === null || viewer.status === "deleted") return null;
      const allowed = reader.as === "staff" ? viewer.status === "active" && viewer.role !== "user" : await canReadPost(ctx, viewer, post);
      return allowed ? { key, cache: "none" } : null;
    }
    if (post.visibility === "private" || !(await isPostImageToken(assetId, args.token))) return null;
    return { key, cache: "private" };
  },
});

/** The message an origin outside APP_ORIGINS gets (or every origin, when it is unset). */
export const VIDEO_ORIGIN_REFUSED = "Video uploads aren't allowed from this site.";

/**
 * Step 1 of a video upload (Task 16): checks the file (a `video/*` type, up to 2 GB) and
 * that `origin`, the page's `window.location.origin`, is on the APP_ORIGINS allowlist, then
 * records a `pending` video asset and has Mux make a direct upload for it (signed-only
 * playback, CORS for that origin, `passthrough` = the asset). Returns the asset and the
 * URL the browser sends the file to (in chunks, with @mux/upchunk). The URL is a
 * capability to upload into the Mux account: it goes back to this caller only and is
 * never stored. Then post it with `posts.create({ type: "video", mediaIds: [assetId] })`;
 * Mux's webhooks take it from there (media/video.ts). If Mux can't make the upload, the
 * asset is `failed` and the error goes back.
 */
export const createVideoUpload = action({
  args: { contentType: v.string(), size: v.number(), origin: v.string() },
  handler: async (ctx, args): Promise<{ assetId: Id<"media_assets">; uploadUrl: string }> => {
    const problem = validateVideoFile(args);
    if (problem !== null) return fail("VALIDATION", problem);
    if (!isAllowedOrigin(args.origin, parseAppOrigins(process.env.APP_ORIGINS))) return fail("VALIDATION", VIDEO_ORIGIN_REFUSED);
    requireMuxApi();
    // Checks the caller (requireUser) and the file again, inside a transaction.
    const assetId: Id<"media_assets"> = await ctx.runMutation(internal.media.video.reserveVideoAsset, {
      contentType: args.contentType,
      size: args.size,
    });
    let upload: { uploadId: string; uploadUrl: string; mirror: Record<string, unknown> };
    try {
      upload = await ctx.runAction(internal.live.providers.mux.client.createDirectUpload, { corsOrigin: args.origin, passthrough: assetId });
    } catch (error) {
      await ctx.runMutation(internal.media.video.abandonVideoAsset, { assetId });
      throw error;
    }
    const recorded = await ctx.runMutation(internal.media.video.recordVideoUpload, { assetId, uploadId: upload.uploadId, mirror: upload.mirror });
    if (!recorded) {
      await ctx.runAction(internal.live.providers.mux.client.cancelDirectUpload, { uploadId: upload.uploadId });
      return fail("UNAUTHENTICATED");
    }
    return { assetId, uploadUrl: upload.uploadUrl };
  },
});

/**
 * Cancels your video upload before it is posted (the Composer's Cancel or Remove): the
 * asset is `failed` at once, then Mux is asked to cancel the upload. If Mux refuses (the
 * file had already arrived), the asset stays failed, so it is never published. Repeating it
 * is harmless. `NOT_FOUND` for an upload that isn't yours; `VALIDATION` once it is on a
 * post (delete the post instead).
 */
export const cancelVideoUpload = action({
  args: { assetId: v.id("media_assets") },
  handler: async (ctx, args): Promise<null> => {
    const uploadId: string | null = await ctx.runMutation(internal.media.video.beginCancelVideoUpload, args);
    if (uploadId === null) return null;
    try {
      await ctx.runAction(internal.live.providers.mux.client.cancelDirectUpload, { uploadId });
    } catch {
      // Mux cancels only uploads still waiting; the asset is failed either way.
      console.warn(`media: Mux didn't cancel upload ${uploadId}; asset ${args.assetId} stays failed`);
    }
    return null;
  },
});
