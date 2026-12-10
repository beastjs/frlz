// Post links, hashtags and mentions, shared by the writers and the renderer.
//
// A tag or a mention starts a word: it is not preceded by a letter, digit or underscore,
// so `issue#42` and `ana@example.com` stay plain text. It runs as far as the allowed
// characters go, and one that runs past its maximum length is not a tag at all (rather
// than a truncated one). Text is NFC-normalised first, so a composed and a decomposed
// accent read as the same tag.

import { webLinks } from "../lib/webLinks";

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
  return unique(tokenizePostText(text).flatMap((token) => token.kind === "hashtag" ? [token.value] : []));
}

/** The usernames the post mentions, lowercased, each once, in the order they first appear. */
export function extractMentions(text: string): string[] {
  return unique(tokenizePostText(text).flatMap((token) => token.kind === "mention" ? [token.value] : []));
}

export type PostTextToken =
  | { kind: "text"; text: string }
  | { kind: "link"; text: string; href: string }
  /** `value`: the lowercased tag or username, for the link. */
  | { kind: "hashtag" | "mention"; text: string; value: string };

function tokenizeUnlinkedText(text: string): PostTextToken[] {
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
    if (index > at) tokens.push({ kind: "text", text: source.slice(at, index) });
    tokens.push(token);
    at = index + length;
  }
  if (at < source.length) tokens.push({ kind: "text", text: source.slice(at) });
  return tokens;
}

/** Links take precedence over hashtags and mentions within their URLs. */
export function tokenizePostText(text: string): PostTextToken[] {
  const tokens: PostTextToken[] = [];
  let at = 0;
  for (const link of webLinks(text)) {
    tokens.push(...tokenizeUnlinkedText(text.slice(at, link.index)));
    tokens.push({ kind: "link", text: link.text, href: link.href });
    at = link.index + link.text.length;
  }
  tokens.push(...tokenizeUnlinkedText(text.slice(at)));
  return tokens;
}
