// The streaming provider abstraction (PLAN §21). Only actions use it; Mux is the one
// implementation (providers/mux/service.ts). Nothing here returns or carries a stream key
// except getStreamKey / resetStreamKey, whose callers hand it straight back to the owner.

export interface CreateStreamInput {
  /** Opaque tag stored on the provider's stream (Mux `passthrough`), e.g. the creator's user ID. */
  passthrough?: string;
}

/** A stream as the app keeps it: IDs only, never the key. */
export interface StreamResult {
  liveStreamId: string;
  /** Signed-only playback (C1): the stream's one playback ID, played with tokens. */
  signedPlaybackId: string;
  status?: string;
  /**
   * The provider's own record with every secret already removed (sanitize.ts
   * `stripSecrets`), for the `mux` component's mirror.
   */
  mirror: Record<string, unknown>;
}

export interface PlaybackTokenOptions {
  /** Defaults to 3600. */
  expiresInSeconds?: number;
  /** `aud` "v", "t" or "s". */
  type: "video" | "thumbnail" | "storyboard";
}

export interface DirectUploadInput {
  /** The browser origin allowed to PUT the file. */
  corsOrigin: string;
  passthrough?: string;
}

export interface DirectUploadResult {
  uploadId: string;
  /**
   * Where the browser sends the file: a capability to upload into the Mux account. It goes
   * back to the uploader only; it is never stored, logged or mirrored.
   */
  uploadUrl: string;
  /** The upload with its URL and every secret removed (sanitize.ts), for the mirror. */
  mirror: Record<string, unknown>;
}

export interface AssetResult {
  assetId: string;
  status?: string;
  liveStreamId?: string;
  signedPlaybackId?: string;
  durationSeconds?: number;
  mirror: Record<string, unknown>;
}

/** A verified provider webhook. `data` is the raw object, which may hold secrets: strip before storing. */
export interface WebhookEvent {
  id: string;
  type: string;
  /** When the provider created the event (ms). */
  createdAt: number;
  objectId?: string;
  data: Record<string, unknown>;
  raw: Record<string, unknown>;
}

export interface StreamingProvider {
  createStream(input: CreateStreamInput): Promise<StreamResult>;
  getStream(streamId: string): Promise<StreamResult>;
  deleteStream(streamId: string): Promise<void>;
  /** Deletes every public playback ID of a stream made before signed-only playback; returns their IDs. */
  removePublicPlaybackIds(streamId: string): Promise<string[]>;
  /**
   * Turns ingest off (the encoder is disconnected and can't reconnect) or back on. An
   * addition to PLAN §21's list, for live.endSession and live.prepareSession.
   */
  setStreamEnabled(streamId: string, enabled: boolean): Promise<void>;
  getStreamKey(streamId: string): Promise<string>;
  resetStreamKey(streamId: string): Promise<string>;
  createPlaybackToken(playbackId: string, options: PlaybackTokenOptions): Promise<string>;
  createDirectUpload(input: DirectUploadInput): Promise<DirectUploadResult>;
  /** Cancels a direct upload that hasn't finished (Mux refuses once it has). */
  cancelDirectUpload(uploadId: string): Promise<void>;
  getAsset(assetId: string): Promise<AssetResult>;
  verifyWebhook(headers: Headers, body: string): Promise<WebhookEvent>;
}
