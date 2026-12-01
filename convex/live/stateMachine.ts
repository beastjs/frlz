// How Mux's live-stream events move a session (PLAN §18, M19, S21). Pure: no Convex
// imports. The processor (live/webhooks.ts) resolves the session, drops out-of-order
// events with `isStaleEvent`, then applies `nextStatus`.
import type { LiveStatus } from "../lib/validators";

/** The Mux events that move a session: `video.live_stream.<event>`. */
export type MuxLiveEvent = "connected" | "active" | "disconnected" | "idle";

const LIVE_EVENTS: Record<string, MuxLiveEvent> = {
  "video.live_stream.connected": "connected",
  "video.live_stream.active": "active",
  "video.live_stream.disconnected": "disconnected",
  "video.live_stream.idle": "idle",
};

/**
 * The session event a Mux webhook type carries, or null. Other live-stream events
 * (`created`, `enabled`, `disabled`, `recording`, `deleted`, ...) only update the mirror.
 */
export function muxLiveEventOf(type: string): MuxLiveEvent | null {
  return LIVE_EVENTS[type] ?? null;
}

/**
 * Where `event` moves a session in `current`, or null for no move.
 * - `connected`: the encoder reached Mux. A prepared (`waiting`) session starts
 *   `connecting`. A reconnecting encoder stays `reconnecting` until it is `active` (S21).
 * - `active`: Mux is broadcasting: `live`, from any open state.
 * - `disconnected`: the encoder dropped. Only a `live` session moves (to `reconnecting`);
 *   Mux keeps the broadcast open for the reconnect window.
 * - `idle`: the broadcast is over: `ended`. Not for a `waiting` session, which never
 *   started; an idle then belongs to an earlier broadcast.
 * Nothing moves out of `ended` or `failed`.
 */
export function nextStatus(current: LiveStatus, event: MuxLiveEvent): LiveStatus | null {
  if (current === "ended" || current === "failed") return null;
  switch (event) {
    case "connected":
      return current === "waiting" ? "connecting" : null;
    case "active":
      return current === "live" ? null : "live";
    case "disconnected":
      return current === "live" ? "reconnecting" : null;
    case "idle":
      return current === "waiting" ? null : "ended";
  }
}

/**
 * True when an event created at `occurredAt` (Mux's `created_at`, ms) is older than the
 * last one applied to the session (`lastEventAt`), so it must not move it (S15).
 */
export function isStaleEvent(occurredAt: number, lastEventAt: number | undefined): boolean {
  return lastEventAt !== undefined && occurredAt < lastEventAt;
}
