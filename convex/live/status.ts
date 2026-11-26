// Session states (PLAN §6). Pure: shared with the UI.
import type { LiveStatus, PostVisibility } from "../lib/validators";

export const FINAL_STATUSES = ["ended", "failed"] as const satisfies readonly LiveStatus[];
/** The states a session can be "open" in: prepared, or broadcasting. */
export const OPEN_STATUSES = ["waiting", "connecting", "live", "reconnecting"] as const satisfies readonly LiveStatus[];

/** True once a session can never move again (`ended` or `failed`). */
export function isFinal(status: LiveStatus): boolean {
  return status === "ended" || status === "failed";
}

/** True while the encoder may be sending (Mux has the stream). */
export function isBroadcasting(status: LiveStatus): boolean {
  return status === "connecting" || status === "live" || status === "reconnecting";
}

/** While Mux is playing it (live, or inside the reconnect window). */
export function isOnAir(status: LiveStatus): boolean {
  return status === "live" || status === "reconnecting";
}

/**
 * `live_stream_sessions.listed` (M20): on the /live list. A public session that is on air.
 * Every write that changes a session's status or visibility sets it from this.
 */
export function isListed(status: LiveStatus, visibility: PostVisibility): boolean {
  return visibility === "public" && isOnAir(status);
}
