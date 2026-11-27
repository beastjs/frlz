// Viewer presence rules shared by the server (live/presence.ts) and the watch page's
// heartbeat loop (src/lib/live/heartbeat.ts). Pure: no Convex imports.

/** How often a watching tab heartbeats. */
export const HEARTBEAT_INTERVAL_MS = 10_000;

/** A tab's token: 16 to 64 URL-safe characters (the client makes 32). */
const TAB_TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

export function isTabToken(token: string): boolean {
  return TAB_TOKEN.test(token);
}
