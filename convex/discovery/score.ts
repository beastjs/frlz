export const HOUR_MS = 60 * 60 * 1000;
export const DISCOVERY_WINDOW_MS = 72 * HOUR_MS;
export const REACTION_WINDOW_MS = 7 * 24 * HOUR_MS;
export const MAX_POSTS_PER_AUTHOR = 2;
export const RELEVANCE_WEIGHT = 0.20;
// No reliable quality signal exists yet. A midpoint keeps the baseline format-neutral.
export const QUALITY = 0.5;

type BaseSignals = {
  ageHours: number;
  reactions: number;
  comments: number;
  reposts: number;
  quality: number;
};

/** The non-personal portion of the discovery score. */
export function baseScore({ ageHours, reactions, comments, reposts, quality }: BaseSignals): number {
  const recency = 1 / (1 + Math.max(0, ageHours) / 6);
  const engagement = Math.min(1, Math.log10(1 + reactions + 2 * comments + 3 * reposts) / 4);
  return 0.25 * recency + 0.25 * engagement + 0.10 * quality;
}
