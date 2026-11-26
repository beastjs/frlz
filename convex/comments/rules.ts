// What a comment may contain, shared by the backend (comments.create) and the comment
// box's check before anything is sent. Pure: no Convex imports.
import { extractMentions, postTextLength } from "../posts/parse";
import { POST_MENTIONS_MAX } from "../posts/rules";

/** Most characters a comment may have (code points, as people count them). */
export const COMMENT_TEXT_MAX = 1000;

/** Why `text` (already trimmed) can't be a comment, or null when it can. */
export function commentTextProblem(text: string): string | null {
  if (text === "") return "Write something first.";
  if (postTextLength(text) > COMMENT_TEXT_MAX) return `Comments can be up to ${COMMENT_TEXT_MAX.toLocaleString("en-US")} characters.`;
  if (extractMentions(text).length > POST_MENTIONS_MAX) return `Mention up to ${POST_MENTIONS_MAX} people.`;
  return null;
}
