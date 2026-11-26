import { defineTable } from "convex/server";
import { v } from "convex/values";

export const vMediaKind = v.union(v.literal("image"), v.literal("video"));
export const vMediaStatus = v.union(v.literal("pending"), v.literal("ready"), v.literal("failed"));

export const mediaTables = {
  // One row per uploaded file. Images live in R2 under `r2Key` (Task 5); videos in Mux
  // (Task 16, media/video.ts). Rows hold keys and ids, never URLs: signed URLs expire, so
  // readers resolve them when they read (see media/r2.ts). A video's Mux upload URL is a
  // capability to upload into the Mux account, so it is never stored anywhere.
  media_assets: defineTable({
    ownerId: v.id("users"),
    kind: vMediaKind,
    /**
     * An image: `pending` from the upload URL until the client confirms its upload finished.
     * A video: `pending` while it uploads and Mux processes it, `ready` once Mux says so,
     * `failed` when the upload was cancelled or errored or Mux couldn't process it (final).
     */
    status: vMediaStatus,
    r2Key: v.optional(v.string()),
    muxUploadId: v.optional(v.string()),
    muxAssetId: v.optional(v.string()),
    /**
     * A video's signed playback ID (playback is signed-only). Never returned by a query:
     * posts.getVideoPlayback hands it out with its tokens after checking access.
     */
    muxPlaybackId: v.optional(v.string()),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    /** A ready video's length, from Mux. */
    durationSeconds: v.optional(v.number()),
    /** A ready video's width / height, from Mux's `aspect_ratio` ("16:9" is 1.777…). */
    aspectRatio: v.optional(v.number()),
    contentType: v.string(),
    /** Bytes, as declared when the upload URL was made (R2 enforces it). */
    size: v.number(),
    createdAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_mux_upload", ["muxUploadId"])
    .index("by_mux_asset", ["muxAssetId"]),
};
