// What a post's text links to: #hashtags and @mentions. Shared by the backend (posts
// record them at write time) and PostCard (which links them). Pure: no Convex imports.
//
// A tag or a mention starts a word: it is not preceded by a letter, digit or underscore,
// so `issue#42` and `ana@example.com` stay plain text. It runs as far as the allowed
// characters go, and one that runs past its maximum length is not a tag at all (rather
// than a truncated one). Text is NFC-normalised first, so a composed and a decomposed
// accent read as the same tag.

/** Most characters a post's text may have. */
export const POST_TEXT_MAX = 2000;

const HASHTAG = /(?<![\p{L}\p{N}_])#([\p{L}\p{N}_]{1,50})(?![\p{L}\p{N}_])/gu;
// Usernames are ASCII (profiles/username.ts); the lookarounds still use Unicode classes
// so `@anaä` is not read as `@ana`.
const MENTION = /(?<![\p{L}\p{N}_])@([A-Za-z0-9_]{3,30})(?![\p{L}\p{N}_])/gu;

/** Characters as people count them (code points), not UTF-16 units: an emoji is 1. */
export function postTextLength(text: string): number {
  let count = 0;
  for (const _ of text) count++;
  return count;
}

function unique(values: Iterable<string>): string[] {
  return [...new Set(values)];
}

/** The key used for hashtag lookups, with or without the leading #. */
export function normalizeHashtag(tag: string): string {
  return tag.trim().replace(/^#/, "").normalize("NFC").toLowerCase();
}

/** The post's hashtags, lowercased, each once, in the order they first appear. */
export function extractHashtags(text: string): string[] {
  return unique(Array.from(text.normalize("NFC").matchAll(HASHTAG), (match) => normalizeHashtag(match[1])));
}

/** The usernames the post mentions, lowercased, each once, in the order they first appear. */
export function extractMentions(text: string): string[] {
  return unique(Array.from(text.normalize("NFC").matchAll(MENTION), (match) => match[1].toLowerCase()));
}

export type PostTextToken =
  | { kind: "text"; text: string }
  /** `value`: the lowercased tag or username, for the link. */
  | { kind: "hashtag" | "mention"; text: string; value: string };

/**
 * The text cut into plain runs, hashtags and mentions, in order; joining every token's
 * `text` gives back the (NFC-normalised) text. What PostCard renders.
 */
export function tokenizePostText(text: string): PostTextToken[] {
  const source = text.normalize("NFC");
  const found: { index: number; length: number; token: PostTextToken }[] = [];
  for (const match of source.matchAll(HASHTAG)) {
    found.push({ index: match.index, length: match[0].length, token: { kind: "hashtag", text: match[0], value: normalizeHashtag(match[1]) } });
  }
  for (const match of source.matchAll(MENTION)) {
    found.push({ index: match.index, length: match[0].length, token: { kind: "mention", text: match[0], value: match[1].toLowerCase() } });
  }
  found.sort((a, b) => a.index - b.index);
  const tokens: PostTextToken[] = [];
  let at = 0;
  for (const { index, length, token } of found) {
    // A # and an @ can never claim the same characters, but stay safe if they did.
    if (index < at) continue;
    if (index > at) tokens.push({ kind: "text", text: source.slice(at, index) });
    tokens.push(token);
    at = index + length;
  }
  if (at < source.length) tokens.push({ kind: "text", text: source.slice(at) });
  return tokens;
}
