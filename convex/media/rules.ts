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
