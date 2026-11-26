// Mux constants and the env names the provider reads. No SDK import: safe in any runtime.

/** Mux's global RTMPS ingest. OBS takes it as the "Server"; the stream key is separate. */
export const MUX_RTMP_URL = "rtmps://global-live.mux.com:443/app";

/** Seconds Mux keeps a broadcast open after the encoder drops (PLAN §18, Review Focus 4). */
export const MUX_RECONNECT_WINDOW_SECONDS = 60;

/** Webhook timestamps older than this are rejected (replay protection). */
export const MUX_WEBHOOK_TOLERANCE_SECONDS = 300;

/** Needed for every Mux API call (create stream, fetch or reset a key, end a broadcast). */
export const MUX_API_ENV = ["MUX_TOKEN_ID", "MUX_TOKEN_SECRET"] as const;
/** Needed to verify `/webhooks/mux` (Task 14). */
export const MUX_WEBHOOK_ENV = "MUX_WEBHOOK_SECRET";
/** Needed to sign playback tokens for restricted sessions (Task 15). */
export const MUX_SIGNING_ENV = ["MUX_SIGNING_KEY_ID", "MUX_SIGNING_PRIVATE_KEY"] as const;

export type MuxPlaybackPolicy = "public" | "signed";
