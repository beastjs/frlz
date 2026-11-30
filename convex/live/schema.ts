import { defineTable } from "convex/server";
import { v } from "convex/values";
import { vLiveStatus, vVisibility } from "../lib/validators";

export const vReplayStatus = v.union(v.literal("processing"), v.literal("ready"), v.literal("failed"));
export type ReplayStatus = "processing" | "ready" | "failed";

/** The Mux live-stream events that move a session (live/stateMachine.ts `MuxLiveEvent`). */
export const vMuxLiveEvent = v.union(v.literal("connected"), v.literal("active"), v.literal("disconnected"), v.literal("idle"));

export const vChatMode = v.union(v.literal("open"), v.literal("followers"), v.literal("disabled"));

export const vBanKind = v.union(v.literal("ban"), v.literal("timeout"));

export const liveTables = {
  // A creator's channel: one persistent Mux live stream per creator (PLAN §18, Strategy B).
  // These rows, not the `mux` component's mirror, decide who owns which stream. The stream
  // key is never stored here or anywhere in Convex: only live.getStreamKey /
  // live.resetStreamKey fetch it from Mux, for the owner or an admin.
  live_streams: defineTable({
    creatorId: v.id("users"),
    muxLiveStreamId: v.string(),
    /**
     * A public playback ID, from channels made before playback became signed-only (Task 15
     * review C1). Never written now, never read; removePublicPlaybackIds clears it.
     */
    muxPlaybackId: v.optional(v.string()),
    /** The playback ID every session plays, with tokens from live.getPlaybackToken. */
    muxSignedPlaybackId: v.string(),
    /**
     * When live.endSession paused ingest (ms). Written before the Mux `disable` call, so a
     * crash between the two still leaves a re-enable to run. A re-enable is scheduled
     * INGEST_COOLDOWN_MS later (live/channel.ts) and prepareSession re-enables at once;
     * either clears this only if it still holds the value it read. Absent means enabled.
     */
    ingestDisabledAt: v.optional(v.number()),
    /**
     * Set with `ingestDisabledAt` by moderation.emergencyEnd (Task 19): this pause has no
     * automatic re-enable, so `reopensAt` is null. Preparing a new broadcast still
     * re-enables (prepareSession), and every re-enable or later pause clears it.
     */
    ingestHeld: v.optional(v.boolean()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_creator", ["creatorId"])
    .index("by_mux_live_stream", ["muxLiveStreamId"]),

  // One row per broadcast on a channel. At most one session per creator is open (not
  // `ended`/`failed`; see live/status.ts) at a time: prepareSession checks it, and the webhook
  // pipeline (live/webhooks.ts) only opens one when none is open.
  live_stream_sessions: defineTable({
    streamId: v.id("live_streams"),
    creatorId: v.id("users"),
    /** Trimmed, 1 to SESSION_TITLE_MAX characters (live/rules.ts). */
    title: v.string(),
    description: v.optional(v.string()),
    /** A ready image the creator uploaded (M17: an asset, not a URL). */
    thumbnailAssetId: v.optional(v.id("media_assets")),
    categoryId: v.optional(v.id("categories")),
    status: vLiveStatus,
    visibility: vVisibility,
    chatMode: vChatMode,
    /** 0 means slow mode is off. */
    slowModeSeconds: v.number(),
    /** The recording's Mux asset (`active_asset_id` at `active`). */
    muxAssetId: v.optional(v.string()),
    /**
     * The recording as a replay: `processing` from `active`, `ready` once the asset has
     * finished recording (`video.asset.live_stream_completed`, or `ready` after the session
     * ended), `failed` on `video.asset.errored` (final). Absent before any asset.
     */
    replayStatus: v.optional(vReplayStatus),
    /**
     * Never written since playback became signed-only (C1); kept optional so older rows
     * still validate. Nothing reads it.
     */
    replayPublicPlaybackId: v.optional(v.string()),
    /** The replay asset's signed playback ID: the only one a replay plays (S19, C1). */
    replaySignedPlaybackId: v.optional(v.string()),
    /** The replay's length (Mux asset `duration`, seconds): how long its playback tokens last. */
    replayDurationSeconds: v.optional(v.number()),
    startedAt: v.optional(v.number()),
    endedAt: v.optional(v.number()),
    /** `never_live`: closed because the encoder dropped before Mux went live (live/webhooks.ts). */
    endedReason: v.optional(v.literal("never_live")),
    /** S15: the newest Mux event applied (Mux `created_at`, ms), so older out-of-order events are ignored. */
    lastEventAt: v.optional(v.number()),
    /** Which event that was: a `connecting` session whose last event is `disconnected` lost its encoder before going live. */
    lastEvent: v.optional(vMuxLiveEvent),
    /**
     * M20: on the /live list (`isListed` in live/status.ts: public and live or reconnecting).
     * Set by every write that changes status or visibility. Optional so rows written before
     * Task 15 stay valid: absent reads as not listed (they were all off air or are ended).
     */
    listed: v.optional(v.boolean()),
    moderationDisposition: v.optional(v.union(v.literal("hidden"), v.literal("removed"))),
    /** A snapshot written by a cron (Task 18), not per join. */
    viewerCount: v.number(),
    peakViewerCount: v.number(),
    // Snapshot of taps accepted before individual reaction timestamps were stored.
    legacyLiveReactions: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_creator_and_status", ["creatorId", "status"])
    .index("by_creator_and_status_and_ended", ["creatorId", "status", "endedAt"])
    .index("by_stream_and_created", ["streamId", "createdAt"])
    .index("by_status_and_started", ["status", "startedAt"])
    .index("by_mux_asset", ["muxAssetId"])
    .index("by_listed_and_viewers", ["listed", "viewerCount"])
    .index("by_category_and_listed_and_viewers", ["categoryId", "listed", "viewerCount"])
    .index("by_category_and_status_and_replay_and_visibility_and_ended", [
      "categoryId", "status", "replayStatus", "visibility", "endedAt",
    ])
    // /img/ asks whether an image is a restricted session's thumbnail (media.servableImage).
    .index("by_thumbnail", ["thumbnailAssetId"])
    .searchIndex("search_title", { searchField: "title", filterFields: ["status", "visibility"] }),

  // S18: a creator's chat moderators (Task 19).
  live_stream_moderators: defineTable({
    creatorId: v.id("users"),
    userId: v.id("users"),
    createdAt: v.number(),
  })
    .index("by_creator", ["creatorId"])
    .index("by_user", ["userId"])
    .index("by_creator_and_user", ["creatorId", "userId"]),

  // S18 + Task 19: a creator's bans and timeouts.
  // - `ban`: channel-wide (no `sessionId`, no `expiresAt`). It denies playback, chat,
  //   reactions and presence (live/access.ts `sessionAccess`).
  // - `timeout`: one session, with `expiresAt` 60, 300 or 600 s on. It blocks chat and
  //   live reactions there, not playback. A job scheduled at `expiresAt` deletes the row.
  // Rows written before Task 19 have no `kind` and count as bans (with their own
  // `sessionId`/`expiresAt`, if any).
  live_stream_bans: defineTable({
    creatorId: v.id("users"),
    userId: v.id("users"),
    kind: v.optional(vBanKind),
    sessionId: v.optional(v.id("live_stream_sessions")),
    expiresAt: v.optional(v.number()),
    reason: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_creator_and_user", ["creatorId", "userId"])
    .index("by_user", ["userId"])
    // The channel's Banned list (moderation.listBans: `kind: "ban"`), newest first. Rows
    // written before Task 19 get their `kind` from moderation.backfillBanKinds.
    .index("by_creator_kind_created", ["creatorId", "kind", "createdAt"])
    // Channel bans (`sessionId` absent) and one session's timeouts, each newest first.
    .index("by_creator_user_session", ["creatorId", "userId", "sessionId"]),
};
