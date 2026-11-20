// Username rules, shared by the backend (claimUsername) and the onboarding form.
// Pure: no Convex imports, so the frontend can import it too.

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 30;

/** Route words and staff-sounding names nobody may claim (checked lowercased). */
export const RESERVED_USERNAMES: readonly string[] = [
  "admin",
  "api",
  "app",
  "creator",
  "live",
  "explore",
  "settings",
  "login",
  "register",
  "search",
  "asgard",
  "me",
  "u",
  "p",
  "c",
  "tag",
  "notifications",
  "bookmarks",
  "onboarding",
  "requests",
];

const RESERVED = new Set(RESERVED_USERNAMES);
const ALLOWED = /^[a-z0-9_]+$/;

/** The case-insensitive key a username is unique by. */
export function usernameKey(name: string): string {
  return name.toLowerCase();
}

/** Why `name` cannot be a username, or null when it can. */
export function validateUsername(name: string): string | null {
  if (name.length < USERNAME_MIN) return `Use at least ${USERNAME_MIN} characters.`;
  if (name.length > USERNAME_MAX) return `Use at most ${USERNAME_MAX} characters.`;
  const key = usernameKey(name);
  if (!ALLOWED.test(key)) return "Use only letters, numbers and underscores.";
  if (RESERVED.has(key)) return "That username is reserved.";
  return null;
}
