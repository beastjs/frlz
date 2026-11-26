import { defineTable } from "convex/server";
import { v } from "convex/values";
import { vLiveStatus, vVisibility } from "../lib/validators";

export const vChatMode = v.union(v.literal("open"), v.literal("followers"), v.literal("disabled"));

export const liveTables = {
  // A creator's channel: one persistent Mux live stream per creator (PLAN §18, Strategy B).
  // These rows, not the `mux` component's mirror, decide who owns which stream. The stream
  // key is never stored here or anywhere in Convex: only live.getStreamKey /
  // live.resetStreamKey fetch it from Mux, for the owner or an admin.
  live_streams: defineTable({
    creatorId: v.id("users"),
    muxLiveStreamId: v.string(),
    /** Public playback ID (public sessions). */
    muxPlaybackId: v.string(),
    /** Signed playback ID, for followers-only and private sessions. */
    muxSignedPlaybackId: v.string(),
    /**
     * When live.endSession paused ingest (ms). Written before the Mux `disable` call, so a
     * crash between the two still leaves a re-enable to run. A re-enable is scheduled
     * INGEST_COOLDOWN_MS later (live/channel.ts) and prepareSession re-enables at once;
     * either clears this only if it still holds the value it read. Absent means enabled.
     */
    ingestDisabledAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_creator", ["creatorId"])
    .index("by_mux_live_stream", ["muxLiveStreamId"]),

  // One row per broadcast on a channel. At most one session per creator is open (not
  // `ended`/`failed`; see live/status.ts) at a time: prepareSession checks it, and Task 14's
  // webhook pipeline only opens one when none is open.
  live_stream_sessions: defineTable({
    streamId: v.id("live_streams"),
    creatorId: v.id("users"),
    /** Trimmed, 1 to SESSION_TITLE_MAX characters (live/rules.ts). */
    title: v.string(),
    description: v.optional(v.string()),
    /** A ready image the creator uploaded (M17: an asset, not a URL). */
    thumbnailAssetId: v.optional(v.id("media_assets")),
    // M17: `categoryId: v.optional(v.id("categories"))` arrives with Task 22.
    status: vLiveStatus,
    visibility: vVisibility,
    chatMode: vChatMode,
    /** 0 means slow mode is off. */
    slowModeSeconds: v.number(),
    muxAssetId: v.optional(v.string()),
    /** S19: the replay asset's two playback IDs (Tasks 14 and 15). */
    replayPublicPlaybackId: v.optional(v.string()),
    replaySignedPlaybackId: v.optional(v.string()),
    startedAt: v.optional(v.number()),
    endedAt: v.optional(v.number()),
    /** S15: the newest Mux event applied (ms), so older out-of-order events are ignored. */
    lastEventAt: v.optional(v.number()),
    /** A snapshot written by a cron (Task 18), not per join. */
    viewerCount: v.number(),
    peakViewerCount: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_creator_and_status", ["creatorId", "status"])
    .index("by_stream_and_created", ["streamId", "createdAt"])
    .index("by_status_and_started", ["status", "startedAt"])
    .index("by_mux_asset", ["muxAssetId"]),

  // S18: a creator's chat moderators (Task 19).
  live_stream_moderators: defineTable({
    creatorId: v.id("users"),
    userId: v.id("users"),
    createdAt: v.number(),
  })
    .index("by_creator", ["creatorId"])
    .index("by_creator_and_user", ["creatorId", "userId"]),

  // S18: a ban from a creator's streams. A timeout is a ban with `sessionId` and
  // `expiresAt` (Task 19).
  live_stream_bans: defineTable({
    creatorId: v.id("users"),
    userId: v.id("users"),
    sessionId: v.optional(v.id("live_stream_sessions")),
    expiresAt: v.optional(v.number()),
    reason: v.optional(v.string()),
    createdAt: v.number(),
  }).index("by_creator_and_user", ["creatorId", "userId"]),
};
