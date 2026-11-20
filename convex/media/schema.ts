import { defineTable } from "convex/server";
import { v } from "convex/values";

export const vMediaKind = v.union(v.literal("image"), v.literal("video"));
export const vMediaStatus = v.union(v.literal("pending"), v.literal("ready"), v.literal("failed"));

export const mediaTables = {
  // One row per uploaded file. Images live in R2 under `r2Key` (Task 5); videos in Mux
  // (Task 16). Rows hold keys and ids, never URLs: signed URLs expire, so readers resolve
  // them when they read (see media/r2.ts).
  media_assets: defineTable({
    ownerId: v.id("users"),
    kind: vMediaKind,
    /** `pending` from the upload URL until the client confirms its upload finished. */
    status: vMediaStatus,
    r2Key: v.optional(v.string()),
    muxUploadId: v.optional(v.string()),
    muxAssetId: v.optional(v.string()),
    muxPlaybackId: v.optional(v.string()),
    width: v.optional(v.number()),
    height: v.optional(v.number()),
    contentType: v.string(),
    /** Bytes, as declared when the upload URL was made (R2 enforces it). */
    size: v.number(),
    createdAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_mux_upload", ["muxUploadId"])
    .index("by_mux_asset", ["muxAssetId"]),
};
