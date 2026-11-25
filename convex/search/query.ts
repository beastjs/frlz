// What every search (people now; posts, live and hashtags in Task 23) does with its
// arguments before touching an index.
import { fail } from "../lib/errors";

/** Longest search a client may send, in characters (the search box stops there too). */
export const MAX_QUERY_LENGTH = 100;
export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 50;

/**
 * `q` trimmed and lowercased, or null when nothing is left (an empty search finds
 * nothing). `VALIDATION` past `MAX_QUERY_LENGTH`.
 */
export function searchTerms(q: string): string | null {
  const terms = q.trim().replace(/\s+/g, " ").toLowerCase();
  if (terms.length > MAX_QUERY_LENGTH) return fail("VALIDATION", `Search is limited to ${MAX_QUERY_LENGTH} characters.`);
  return terms === "" ? null : terms;
}

/** How many results to return: `limit` as a whole number from 1 to `MAX_LIMIT`, `DEFAULT_LIMIT` when absent. */
export function resultLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, Math.floor(limit)));
}
