// What a broadcast's details may contain, shared by the backend (live.prepareSession /
// live.updateSession) and the Go Live form's check before anything is sent. Pure.
import { postTextLength } from "../posts/parse";

export const SESSION_TITLE_MAX = 100;
export const SESSION_DESCRIPTION_MAX = 1000;

/** Why `title` (already trimmed) can't be a broadcast title, or null when it can. */
export function sessionTitleProblem(title: string): string | null {
  if (title === "") return "Give your broadcast a title.";
  if (postTextLength(title) > SESSION_TITLE_MAX) return `Titles can be up to ${SESSION_TITLE_MAX} characters.`;
  return null;
}

/** Why `description` (already trimmed) can't be a broadcast description, or null when it can. */
export function sessionDescriptionProblem(description: string): string | null {
  if (postTextLength(description) > SESSION_DESCRIPTION_MAX) {
    return `Descriptions can be up to ${SESSION_DESCRIPTION_MAX.toLocaleString("en-US")} characters.`;
  }
  return null;
}

/** Live playback tokens last an hour; the watch page asks for a fresh set before they run out. */
export const LIVE_TOKEN_SECONDS = 3600;
/** The longest a replay's tokens last. */
export const REPLAY_TOKEN_MAX_SECONDS = 12 * 3600;

/**
 * How long playback tokens last. Swapping tokens reloads the player, so a replay's last
 * its whole length plus an hour (capped at 12 hours) and almost never need a swap
 * mid-play. Live, and a replay of unknown length, get an hour.
 */
export function playbackTokenSeconds(streamType: "live" | "on-demand", durationSeconds: number | undefined): number {
  if (streamType === "live" || durationSeconds === undefined || !(durationSeconds > 0)) return LIVE_TOKEN_SECONDS;
  return Math.min(REPLAY_TOKEN_MAX_SECONDS, Math.ceil(durationSeconds) + LIVE_TOKEN_SECONDS);
}
