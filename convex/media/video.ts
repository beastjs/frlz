// Video uploads (Task 16): the `media_assets` side of a Mux direct upload, and what Mux's
// upload and asset webhooks do to it. media.createVideoUpload reserves a `pending` asset
// here, has Mux make the upload (its `passthrough` is the asset's ID) and records the
// upload ID; the browser sends the file straight to Mux. Then, through Task 14's processor
// (live/webhooks.ts) and `webhook_events`:
// - `video.upload.asset_created` records the Mux asset ID;
// - `video.asset.ready` stores the signed playback ID, length and shape, marks the asset
//   `ready` and publishes its post (posts/video.ts);
// - `video.asset.errored`, `video.upload.errored` and `video.upload.cancelled` mark the
//   asset and its post `failed`.
// `failed` is final, and every step is safe to repeat. The upload URL is never stored here
// or in the mirror (sanitize.ts strips it).
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { requireUser } from "../lib/auth";
import { fail } from "../lib/errors";
import { enforceRateLimit } from "../lib/rateLimits";
import { mirrorAsset, mirrorUpload } from "../live/providers/mux/sanitize";
import { failVideoPost, postOfAsset, publishVideoPost } from "../posts/video";
import { syncReel } from "../reels/list";
import { isVideoContentType, validateVideoFile } from "./rules";

/** Step 1 of createVideoUpload: a `pending` video asset for the caller, checked. */
export const reserveVideoAsset = internalMutation({
  args: { contentType: v.string(), size: v.number() },
  returns: v.id("media_assets"),
  handler: async (ctx, args): Promise<Id<"media_assets">> => {
    const user = await requireUser(ctx);
    const problem = validateVideoFile(args);
    if (problem !== null || !isVideoContentType(args.contentType)) return fail("VALIDATION", problem ?? undefined);
    await enforceRateLimit(ctx, "uploadUrl", user._id);
    return await ctx.db.insert("media_assets", {
      ownerId: user._id,
      kind: "video",
      status: "pending",
      contentType: args.contentType,
      size: args.size,
      createdAt: Date.now(),
    });
  },
});

/** Step 2: Mux made the upload. Records its ID and mirrors it (the URL already stripped). */
export const recordVideoUpload = internalMutation({
  args: { assetId: v.id("media_assets"), uploadId: v.string(), mirror: v.record(v.string(), v.any()) },
  returns: v.boolean(),
  handler: async (ctx, args): Promise<boolean> => {
    const asset = await ctx.db.get("media_assets", args.assetId);
    if (asset === null) return false;
    const owner = await ctx.db.get("users", asset.ownerId);
    if (owner === null || owner.status === "deleted") return false;
    await ctx.db.patch("media_assets", args.assetId, { muxUploadId: args.uploadId });
    await mirrorSafely(() => mirrorUpload(ctx, args.mirror));
    return true;
  },
});

/** Mux couldn't make the upload: the reserved asset is `failed`. */
export const abandonVideoAsset = internalMutation({
  args: { assetId: v.id("media_assets") },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    if (await ctx.db.get("media_assets", args.assetId) !== null) {
      await ctx.db.patch("media_assets", args.assetId, { status: "failed" });
    }
    return null;
  },
});

/**
 * Step 1 of cancelVideoUpload: the caller's own upload, not yet on a post, is `failed` now
 * (so a late `ready` publishes nothing). Returns the upload ID for Mux's cancel, or null
 * when it was already failed. `NOT_FOUND` for someone else's (an upload's existence isn't
 * theirs to know); `VALIDATION` once it is on a post (delete the post instead).
 */
export const beginCancelVideoUpload = internalMutation({
  args: { assetId: v.id("media_assets") },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, args): Promise<string | null> => {
    const user = await requireUser(ctx);
    const asset = await ctx.db.get("media_assets", args.assetId);
    if (asset === null || asset.ownerId !== user._id || asset.kind !== "video") return fail("NOT_FOUND");
    if ((await postOfAsset(ctx, asset._id)) !== null) return fail("VALIDATION", "This video is already posted. Delete the post instead.");
    if (asset.status === "failed") return null;
    await ctx.db.patch("media_assets", asset._id, { status: "failed" });
    return asset.muxUploadId ?? null;
  },
});

// ---- Webhooks (called by live/webhooks.ts's processor) ----

const LOG = "webhooks/mux:";

/** The mirror is a copy: a failed write is logged and never blocks the app's own update. */
async function mirrorSafely(write: () => Promise<unknown>): Promise<void> {
  try {
    await write();
  } catch {
    console.error(`${LOG} video mirror update failed`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringField(data: Record<string, unknown>, key: string): string | undefined {
  const value = data[key];
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** The video asset `passthrough` names, if it is one of ours. */
async function videoByPassthrough(ctx: MutationCtx, passthrough: string | undefined): Promise<Doc<"media_assets"> | null> {
  if (passthrough === undefined) return null;
  const id = ctx.db.normalizeId("media_assets", passthrough);
  const asset = id === null ? null : await ctx.db.get("media_assets", id);
  return asset !== null && asset.kind === "video" ? asset : null;
}

async function videoByUpload(ctx: MutationCtx, uploadId: string | undefined): Promise<Doc<"media_assets"> | null> {
  if (uploadId === undefined) return null;
  const asset = await ctx.db
    .query("media_assets")
    .withIndex("by_mux_upload", (q) => q.eq("muxUploadId", uploadId))
    .first();
  return asset !== null && asset.kind === "video" ? asset : null;
}

/** Marks a video asset and its post `failed` (final). */
async function failVideo(ctx: MutationCtx, asset: Doc<"media_assets">): Promise<boolean> {
  const changed = asset.status !== "failed";
  if (changed) await ctx.db.patch("media_assets", asset._id, { status: "failed" });
  const postChanged = await failVideoPost(ctx, asset._id);
  return changed || postChanged;
}

export type VideoEventOutcome = "applied" | "mirrored" | "no_change" | "unknown_asset";

/**
 * A `video.upload.*` event. The upload is found by its ID, or by the asset it names in
 * `new_asset_settings.passthrough`; anything else is `unknown_asset`.
 */
export async function processVideoUploadEvent(
  ctx: MutationCtx,
  type: string,
  data: Record<string, unknown>,
): Promise<VideoEventOutcome> {
  const settings = isRecord(data.new_asset_settings) ? data.new_asset_settings : {};
  const asset = (await videoByUpload(ctx, stringField(data, "id"))) ?? (await videoByPassthrough(ctx, stringField(settings, "passthrough")));
  if (asset === null) return "unknown_asset";
  await mirrorSafely(() => mirrorUpload(ctx, data));

  if (type === "video.upload.asset_created") {
    const muxAssetId = stringField(data, "asset_id");
    if (muxAssetId === undefined || asset.muxAssetId === muxAssetId) return "no_change";
    await ctx.db.patch("media_assets", asset._id, { muxAssetId });
    return "applied";
  }
  if (type === "video.upload.errored" || type === "video.upload.cancelled") {
    return (await failVideo(ctx, asset)) ? "applied" : "no_change";
  }
  return "mirrored";
}

/** The asset an uploaded (not live) asset event is about: by `passthrough`, its upload, or its Mux ID. */
export async function videoForAssetEvent(ctx: MutationCtx, data: Record<string, unknown>): Promise<Doc<"media_assets"> | null> {
  const byPassthrough = await videoByPassthrough(ctx, stringField(data, "passthrough"));
  if (byPassthrough !== null) return byPassthrough;
  const byUpload = await videoByUpload(ctx, stringField(data, "upload_id"));
  if (byUpload !== null) return byUpload;
  const muxAssetId = stringField(data, "id");
  if (muxAssetId === undefined) return null;
  const byAsset = await ctx.db
    .query("media_assets")
    .withIndex("by_mux_asset", (q) => q.eq("muxAssetId", muxAssetId))
    .first();
  return byAsset !== null && byAsset.kind === "video" ? byAsset : null;
}

/** Mux's `aspect_ratio` ("16:9") as width / height, or undefined. */
export function aspectRatioOf(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined;
  const match = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(value.trim());
  if (match === null) return undefined;
  const ratio = Number(match[1]) / Number(match[2]);
  return Number.isFinite(ratio) && ratio > 0 ? ratio : undefined;
}

/** What a ready asset tells the video asset: its signed playback ID, length and size. */
function readyFieldsOf(data: Record<string, unknown>): Partial<Doc<"media_assets">> {
  const ids = Array.isArray(data.playback_ids) ? data.playback_ids.filter(isRecord) : [];
  const signedId = ids.find((entry) => entry.policy === "signed" && typeof entry.id === "string")?.id as string | undefined;
  const duration = typeof data.duration === "number" && Number.isFinite(data.duration) && data.duration > 0 ? data.duration : undefined;
  const tracks = Array.isArray(data.tracks) ? data.tracks.filter(isRecord) : [];
  const video = tracks.find((track) => track.type === "video");
  const size = (key: string) => {
    const value = video?.[key];
    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
  };
  const width = size("max_width");
  const height = size("max_height");
  const aspectRatio = aspectRatioOf(data.aspect_ratio) ?? (width !== undefined && height !== undefined ? width / height : undefined);
  return {
    ...(signedId === undefined ? {} : { muxPlaybackId: signedId }),
    ...(duration === undefined ? {} : { durationSeconds: duration }),
    ...(aspectRatio === undefined ? {} : { aspectRatio }),
    ...(width === undefined ? {} : { width }),
    ...(height === undefined ? {} : { height }),
  };
}

/**
 * A `video.asset.*` event for an uploaded video. `ready` with a signed playback ID makes
 * it `ready` and publishes its post; `errored` (or a `ready` with no signed ID, which this
 * app never asks for) fails both. A failed video stays failed, and a ready one stays ready.
 */
export async function processVideoAssetEvent(
  ctx: MutationCtx,
  type: string,
  data: Record<string, unknown>,
  asset: Doc<"media_assets">,
): Promise<VideoEventOutcome> {
  await mirrorSafely(() => mirrorAsset(ctx, data));
  const muxAssetId = stringField(data, "id");
  const idPatch = muxAssetId !== undefined && asset.muxAssetId === undefined ? { muxAssetId } : {};

  if (type === "video.asset.errored") {
    // A ready video stays ready: its post is published and plays. An `errored` after
    // `ready` is out of date, and the processor logs it (with its event ID) as no_change.
    if (asset.status === "ready") return "no_change";
    if (Object.keys(idPatch).length > 0) await ctx.db.patch("media_assets", asset._id, idPatch);
    return (await failVideo(ctx, asset)) ? "applied" : "no_change";
  }
  if (type !== "video.asset.ready") {
    if (Object.keys(idPatch).length === 0) return "mirrored";
    await ctx.db.patch("media_assets", asset._id, idPatch);
    return "applied";
  }
  if (asset.status === "failed") return "no_change";
  const fields = readyFieldsOf(data);
  if (fields.muxPlaybackId === undefined) {
    console.warn(`${LOG} video asset ${asset._id} is ready without a signed playback ID`);
    return (await failVideo(ctx, asset)) ? "applied" : "no_change";
  }
  await ctx.db.patch("media_assets", asset._id, { ...idPatch, ...fields, status: "ready" });
  const published = await publishVideoPost(ctx, asset._id);
  if (asset.status === "ready" && !published) {
    // A repeat can still bring another length or shape, which decide a place in Reels.
    const post = await postOfAsset(ctx, asset._id);
    if (post?.status === "published") await syncReel(ctx, post._id);
  }
  return asset.status === "ready" && !published ? "no_change" : "applied";
}
