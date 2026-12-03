// What may be uploaded as an image, shared by the backend (createImageUploadUrl) and
// ImageUpload's check before anything leaves the browser. Pure: no Convex imports.

export const IMAGE_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export type ImageContentType = (typeof IMAGE_CONTENT_TYPES)[number];

/** 10 MB. */
export const IMAGE_MAX_BYTES = 10 * 1024 * 1024;

/** For a file input's `accept`. */
export const IMAGE_ACCEPT = IMAGE_CONTENT_TYPES.join(",");

export function isImageContentType(contentType: string): contentType is ImageContentType {
  return (IMAGE_CONTENT_TYPES as readonly string[]).includes(contentType);
}

/** Why this file cannot be uploaded as an image, or null when it can. */
export function validateImageFile(file: { contentType: string; size: number }): string | null {
  if (!isImageContentType(file.contentType)) return "Choose a JPG, PNG, WebP or GIF image.";
  if (!Number.isInteger(file.size) || file.size <= 0) return "That file is empty.";
  if (file.size > IMAGE_MAX_BYTES) return "Choose an image up to 10 MB.";
  return null;
}

// What may be uploaded as a video, shared by media.createVideoUpload and the Composer's
// check before anything leaves the browser.

/** 2 GB. */
export const VIDEO_MAX_BYTES = 2 * 1024 * 1024 * 1024;

/** For a file input's `accept`. */
export const VIDEO_ACCEPT = "video/*";

export function isVideoContentType(contentType: string): boolean {
  return /^video\/[a-z0-9][a-z0-9.+-]*$/i.test(contentType);
}

/** Why this file cannot be uploaded as a video, or null when it can. */
export function validateVideoFile(file: { contentType: string; size: number }): string | null {
  if (!isVideoContentType(file.contentType)) return "Choose a video file.";
  if (!Number.isInteger(file.size) || file.size <= 0) return "That file is empty.";
  if (file.size > VIDEO_MAX_BYTES) return "Choose a video up to 2 GB.";
  return null;
}

/**
 * The browser origins allowed to upload videos (Mux's `cors_origin`): APP_ORIGINS, a
 * comma-separated list such as "http://localhost:3000,https://super-crush.example". Each entry is
 * trimmed; empty entries are ignored.
 */
export function parseAppOrigins(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
}

/** True when `origin` (the page's `window.location.origin`) is exactly one of `allowed`. */
export function isAllowedOrigin(origin: string, allowed: readonly string[]): boolean {
  return origin !== "" && allowed.includes(origin);
}
