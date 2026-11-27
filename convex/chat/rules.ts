// What a chat message may contain, shared by chat.send and the ChatPanel's check before
// anything is sent. Pure: no Convex imports.
import { postTextLength } from "../posts/parse";

/** Most characters a chat message may have (code points, as people count them). */
export const CHAT_MESSAGE_MAX = 500;

/** How many messages chat.listRecent returns: the newest, oldest first. */
export const CHAT_RECENT_LIMIT = 50;

/** Most line breaks a message keeps: lines past the fifth join it, with spaces. */
export const CHAT_LINE_BREAKS_MAX = 4;

// Control characters (Unicode Cc) except the newline that Shift+Enter types, the
// bidirectional embedding, override and isolate marks (they can make a message read
// backwards or spill into the next line's direction), and the zero-width characters
// (spaces, non-joiner, direction marks, word joiner, invisible operators, BOM) that make
// a message look empty or hide text. U+200D, the zero-width joiner, stays: emoji use it.
// Tabs become a space first.
// eslint-disable-next-line no-control-regex
const STRIPPED = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

// What doesn't count as something to read on its own: whitespace, combining marks,
// format characters (Cf: soft hyphens, the Arabic letter mark, tag characters, the emoji
// joiner), variation selectors, and characters drawn blank (Braille blank, the Hangul
// fillers, the Mongolian vowel separator, the combining grapheme joiner). They stay in
// the text (a flag needs its tags); they just can't be all there is.
const NOT_VISIBLE = /[\s\p{M}\p{Cf}\u034F\u115F\u1160\u180E\u2800\u3164\uFE00-\uFE0F\uFFA0]/gu;

/**
 * `raw` as it is stored: line breaks unified (U+2028 and U+2029 included), tabs spaced, control and zero-width
 * characters removed, space around line breaks dropped, blank lines collapsed to one,
 * trimmed, and at most CHAT_LINE_BREAKS_MAX line breaks (later lines join the last one,
 * with spaces), so one message can't flood the chat with empty lines.
 */
export function cleanChatContent(raw: string): string {
  const text = raw
    // CRLF, CR and the Unicode line and paragraph separators are all one line break.
    .replace(/\r\n?|[\u2028\u2029]/g, "\n")
    .replace(/\t/g, " ")
    .replace(STRIPPED, "")
    .replace(/[^\S\n]*\n[^\S\n]*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const lines = text.split("\n");
  if (lines.length <= CHAT_LINE_BREAKS_MAX + 1) return text;
  const rest = lines.slice(CHAT_LINE_BREAKS_MAX).filter((line) => line !== "");
  return [...lines.slice(0, CHAT_LINE_BREAKS_MAX), rest.join(" ")].join("\n");
}

/** Whether `content` has anything to read: not only blanks, marks or joiners. */
export function hasVisibleText(content: string): boolean {
  return content.replace(NOT_VISIBLE, "") !== "";
}

/** Characters in a cleaned message. */
export function chatContentLength(content: string): number {
  return postTextLength(content);
}

/** Why `content` (already cleaned) can't be sent, or null when it can. */
export function chatContentProblem(content: string): string | null {
  if (!hasVisibleText(content)) return "Write a message first.";
  if (chatContentLength(content) > CHAT_MESSAGE_MAX) return `Messages can be up to ${CHAT_MESSAGE_MAX} characters.`;
  return null;
}

/**
 * The message BANNED carries when a timeout (Task 19), not a ban, refuses a chat message
 * or a live reaction; it comes with `retryAfter`. The UI matches on it.
 */
export const TIMED_OUT = "You're timed out";
