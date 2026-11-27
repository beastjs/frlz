// Live reactions (Task 18). Pure: shared with the UI's reaction bar.
import type { LiveReactionType } from "../lib/validators";

/** The three reactions a broadcast takes, in the bar's order. */
export const LIVE_REACTION_TYPES = ["love", "fire", "clap"] as const satisfies readonly LiveReactionType[];

/** True for one of LIVE_REACTION_TYPES (an own value, never an inherited name like "toString"). */
export function isLiveReactionType(value: string): value is LiveReactionType {
  return (LIVE_REACTION_TYPES as readonly string[]).includes(value);
}

/** Every type at zero: what a broadcast with no reactions yet totals. */
export function emptyLiveTotals(): Record<LiveReactionType, number> {
  return { love: 0, fire: 0, clap: 0 };
}
