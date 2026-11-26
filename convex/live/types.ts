// What the live queries return. No stream key, ever (Review Focus 5).
import type { Id } from "../_generated/dataModel";
import type { LiveStatus, PostVisibility } from "../lib/validators";
import type { ReplayStatus } from "./schema";

export type ChatMode = "open" | "followers" | "disabled";

/** A broadcast as its creator sees it on the Go Live page. */
export interface SessionView {
  sessionId: Id<"live_stream_sessions">;
  title: string;
  description: string | null;
  visibility: PostVisibility;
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
  /** The creator's open (not ended or failed) session, if any. */
  activeSession: SessionView | null;
  /**
   * With no open session: the last broadcast that went live (now ended), or one closed
   * because its encoder dropped before going live (`endedReason`), else null.
   */
  lastSession: SessionView | null;
}
