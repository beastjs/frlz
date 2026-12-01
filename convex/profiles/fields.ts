// Rules for the editable profile fields, shared by the backend and the edit forms.
// Pure: no Convex imports. Each check takes the already-trimmed value and returns why it
// is not allowed, or null.

export const DISPLAY_NAME_MAX = 50;
export const BIO_MAX = 160;
export const WEBSITE_MAX = 200;

export function validateDisplayName(name: string): string | null {
  if (name.length === 0) return "Enter a display name.";
  if (name.length > DISPLAY_NAME_MAX) return `Use at most ${DISPLAY_NAME_MAX} characters.`;
  return null;
}

/** An empty bio is allowed (it clears the bio). */
export function validateBio(bio: string): string | null {
  if (bio.length > BIO_MAX) return `Keep your bio to ${BIO_MAX} characters.`;
  return null;
}

/** An empty website is allowed (it clears the link). Otherwise a full https:// address. */
export function validateWebsite(website: string): string | null {
  if (website.length === 0) return null;
  if (website.length > WEBSITE_MAX) return `Use at most ${WEBSITE_MAX} characters.`;
  if (/\s/.test(website) || !/^https:\/\//i.test(website)) return "Use a full address starting with https://";
  let url: URL;
  try {
    url = new URL(website);
  } catch {
    return "That doesn't look like a web address.";
  }
  if (url.protocol !== "https:" || !url.hostname.includes(".")) return "That doesn't look like a web address.";
  // "https://google.com@evil.example" goes to evil.example: refuse anything before an "@".
  if (url.username !== "" || url.password !== "" || /^https:\/\/[^/?#]*@/i.test(website)) {
    return "Remove the part before the @ from the address.";
  }
  return null;
}
