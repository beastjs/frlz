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
