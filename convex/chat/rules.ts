// What a chat message may contain, shared by chat.send and the ChatPanel's check before
// anything is sent. Pure: no Convex imports.
import { postTextLength } from "../posts/parse";

/** Most characters a chat message may have (code points, as people count them). */
export const CHAT_MESSAGE_MAX = 500;

/** How many messages chat.listRecent returns: the newest, oldest first. */
export const CHAT_RECENT_LIMIT = 50;

// Control characters (Unicode Cc) except the newline that Shift+Enter types, and the
// bidirectional embedding, override and isolate marks (they can make a message read
// backwards or spill into the next line's direction). Tabs become a space first.
// eslint-disable-next-line no-control-regex
const STRIPPED = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F‪-‮⁦-⁩]/g;

/** `raw` as it is stored: line breaks unified, tabs spaced, control characters removed, then trimmed. */
export function cleanChatContent(raw: string): string {
  return raw.replace(/\r\n?/g, "\n").replace(/\t/g, " ").replace(STRIPPED, "").trim();
}

/** Characters in a cleaned message. */
export function chatContentLength(content: string): number {
  return postTextLength(content);
}

/** Why `content` (already cleaned) can't be sent, or null when it can. */
export function chatContentProblem(content: string): string | null {
  if (content === "") return "Write a message first.";
  if (chatContentLength(content) > CHAT_MESSAGE_MAX) return `Messages can be up to ${CHAT_MESSAGE_MAX} characters.`;
  return null;
}
