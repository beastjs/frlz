// What the live queries return. No stream key, ever (Review Focus 5).
import { type Infer, v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { type LiveStatus, type PostVisibility, vLiveStatus } from "../lib/validators";
import { type ProfileView, vProfileView } from "../profiles/types";
import type { ReplayStatus } from "./schema";

export type ChatMode = "open" | "followers" | "disabled";

export const vVideoDownload = v.union(
  v.object({ status: v.literal("preparing") }),
  v.object({ status: v.literal("ready"), url: v.string() }),
);
export type VideoDownload = Infer<typeof vVideoDownload>;

/** A broadcast as its creator sees it on the Go Live page. */
export interface SessionView {
  sessionId: Id<"live_stream_sessions">;
  title: string;
  description: string | null;
  visibility: PostVisibility;
  categoryId?: Id<"categories">;
  status: LiveStatus;
  /** Connecting, but the encoder dropped before Mux went live (it ends unless OBS reconnects). */
  encoderDropped: boolean;
  thumbnailAssetId: Id<"media_assets"> | null;
  thumbnailUrl: string | null;
  chatMode: ChatMode;
  slowModeSeconds: number;
  startedAt: number | null;
  endedAt: number | null;
  /** `never_live` when it was closed because the encoder dropped before going live. */
  endedReason: "never_live" | null;
  /** The recording as a replay; null before the broadcast has one. */
  replayStatus: ReplayStatus | null;
  /** Viewers now (the Task 18 snapshot, every ~10 s while on air; 0 once it has ended). */
  viewerCount: number;
  /** The most viewers it had at once. */
  peakViewerCount: number;
  createdAt: number;
}

/** live.getBroadcastConfig: what OBS needs, minus the key (fetched by live.getStreamKey). */
export interface BroadcastConfig {
  rtmpUrl: string;
  /** False when this deployment has no Mux credentials ("Streaming isn't set up yet"). */
  streamingConfigured: boolean;
  channelExists: boolean;
  streamId: Id<"live_streams"> | null;
  /** Ingest is off after a broadcast was ended from the app; OBS can't connect until it reopens. */
  ingestPaused: boolean;
  /** When a paused channel reopens on its own (ms), or null when not paused. Past it, re-enabling is being retried. */
  reopensAt: number | null;
  /**
   * An admin ended the last broadcast (moderation.emergencyEnd): ingest stays off with no
   * automatic re-enable (`reopensAt` is null) until the creator prepares a new broadcast.
   */
  ingestHeld: boolean;
  /** The creator's open (not ended or failed) session, if any. */
  activeSession: SessionView | null;
  /**
   * With no open session: the last broadcast that went live (now ended), or one closed
   * because its encoder dropped before going live (`endedReason`), else null.
   */
  lastSession: SessionView | null;
}

/**
 * What the viewer page does with a session it may watch:
 * - `upcoming`: prepared or connecting, nothing to play yet;
 * - `live`: on air (live or reconnecting);
 * - `replay`: ended, with a ready replay;
 * - `replay_processing`: ended, the replay is being prepared;
 * - `replay_unavailable`: ended with no replay (failed, missing, or never live).
 */
export type ViewerPhase = "upcoming" | "live" | "replay" | "replay_processing" | "replay_unavailable";

export type StreamType = "live" | "on-demand";

/**
 * How to play it. Always `signed` (playback is signed-only, Task 15 review C1) and it
 * carries no ID: the page asks live.getPlaybackToken, which checks access again, for the
 * signed ID and its tokens. Every viewer does, signed out included.
 */
export type ViewerPlayback = { kind: "signed"; streamType: StreamType };

/** A session as a viewer who may watch it sees it. */
export interface ViewerSessionView {
  sessionId: Id<"live_stream_sessions">;
  title: string;
  description: string | null;
  status: LiveStatus;
  visibility: PostVisibility;
  thumbnailUrl: string | null;
  startedAt: number | null;
  endedAt: number | null;
  /** Viewers now: a snapshot written every ~10 s while on air (live/presence.ts), 0 once ended. */
  viewerCount: number;
}

/**
 * live.getForViewer. Null for a missing session, and also for one the viewer must not
 * know about (a block either way, a private session, one that never went live), so the
 * two can't be told apart. A denial carries the creator's card and nothing about the
 * session.
 */
export type ViewerResult =
  | {
      access: "granted";
      session: ViewerSessionView;
      creator: ProfileView;
      /** The viewer is the creator (they may manage it from Go Live). */
      isCreator: boolean;
      phase: ViewerPhase;
      /** Null unless there is something to play (`live` or `replay`). */
      playback: ViewerPlayback | null;
    }
  | { access: "denied"; reason: "followers_only" | "banned"; creator: ProfileView }
  | null;

/** live.getPlaybackToken: the signed playback ID and its three tokens. Never stored or logged. */
export interface PlaybackTokens {
  playbackId: string;
  tokens: { playback: string; thumbnail: string; storyboard: string };
  /** When the tokens run out (ms); the page asks for a fresh set before then. */
  expiresAt: number;
}

/** A card on the /live grid. */
export const vLiveCard = v.object({
  sessionId: v.id("live_stream_sessions"),
  title: v.string(),
  status: vLiveStatus,
  startedAt: v.union(v.number(), v.null()),
  viewerCount: v.number(),
  thumbnailUrl: v.union(v.string(), v.null()),
  creator: vProfileView,
});
export type LiveCard = Infer<typeof vLiveCard>;

/** The profile's Live badge and Streaming tab: the creator's session on air, if the viewer may watch it. */
export interface LiveNow {
  sessionId: Id<"live_stream_sessions">;
  title: string;
  status: LiveStatus;
  startedAt: number | null;
  viewerCount: number;
  thumbnailUrl: string | null;
}

/** A past stream on the profile's Streaming tab. */
export interface ReplayCard {
  sessionId: Id<"live_stream_sessions">;
  title: string;
  startedAt: number | null;
  endedAt: number | null;
  thumbnailUrl: string | null;
}
