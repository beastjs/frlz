import { fail } from "./errors";

export const SPAM_WINDOW_MS = 10 * 60_000;
const MAX_LINKS = 3;
const PRIOR_DUPLICATES = 2;
const LINKS = /\b(?:https?:\/\/|www\.)[^\s<>()]+/gi;

function normalizeText(text: string): string {
  return text.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

function hasTooManyLinks(normalized: string): boolean {
  return (normalized.match(LINKS)?.length ?? 0) > MAX_LINKS;
}

/** Recent texts are earlier submissions by this author within the spam window. */
export function looksLikeSpam(text: string, recentTexts: string[]): boolean {
  const normalized = normalizeText(text);
  if (normalized === "") return false;
  return hasTooManyLinks(normalized)
    || recentTexts.filter((recent) => normalizeText(recent) === normalized).length >= PRIOR_DUPLICATES;
}

/** Check links before reading history, and stop reading once the text matches twice. */
export async function enforceSpamCheck<Row>(
  text: string,
  recent: AsyncIterable<Row>,
  textOf: (row: Row) => string | undefined,
): Promise<void> {
  const normalized = normalizeText(text);
  if (normalized === "") return;
  if (hasTooManyLinks(normalized)) fail("SPAM");
  let duplicates = 0;
  for await (const row of recent) {
    const previous = textOf(row);
    if (previous === undefined || normalizeText(previous) !== normalized) continue;
    duplicates += 1;
    if (duplicates >= PRIOR_DUPLICATES) fail("SPAM");
  }
}
