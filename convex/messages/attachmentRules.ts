import type { ImageContentType } from "../media/rules";

export const MESSAGE_ATTACHMENT_PATH = "/message-attachment";
export const MAX_MESSAGE_FILES = 4;
export const MAX_MESSAGE_FILE_BYTES = 10 * 1024 * 1024;
// Keep each Convex bytes value below 1 MiB. Send all chunks in a single mutation.
export const MESSAGE_FILE_CHUNK_BYTES = 512 * 1024;
const IMAGE_HEADER_BYTES = 14;

/** Check the raster signatures listed in the WHATWG MIME Sniffing Standard, §6.1. */
export async function messageImageType(file: Blob): Promise<ImageContentType | null> {
  const bytes = new Uint8Array(await file.slice(0, IMAGE_HEADER_BYTES).arrayBuffer());
  const ascii = String.fromCharCode(...bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (ascii.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (ascii.startsWith("GIF87a") || ascii.startsWith("GIF89a")) return "image/gif";
  if (ascii.startsWith("RIFF") && ascii.startsWith("WEBPVP", 8)) return "image/webp";
  return null;
}

/** Older attachments have no image flag. The preview endpoint checks their bytes. */
export function mightBeMessageImage(name: string): boolean {
  return /\.(jpe?g|png|gif|webp)$/i.test(name);
}

export function messageFileProblem(files: readonly { size: number }[]): string | null {
  if (files.length > MAX_MESSAGE_FILES) return `Attach up to ${MAX_MESSAGE_FILES} files per message.`;
  if (files.some((file) => file.size === 0)) return "Empty files can't be attached.";
  if (files.reduce((total, file) => total + file.size, 0) > MAX_MESSAGE_FILE_BYTES) {
    return "Attachments can total up to 10 MB per message.";
  }
  return null;
}

export function cleanMessageFileName(name: string): string {
  // Keep filenames legible and remove path separators and directional formatting.
  return name.replace(/[\p{Cc}\p{Cf}/\\]/gu, "_").trim();
}
