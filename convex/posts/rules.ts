// What a post may contain, shared by the backend (posts.create / posts.update) and the
// Composer's check before anything is sent. Pure: no Convex imports.
import type { PostType } from "../lib/validators";
import { extractHashtags, extractMentions, POST_TEXT_MAX, postTextLength } from "./parse";

export { POST_TEXT_MAX };

/** Most images one post may have. */
export const POST_MEDIA_MAX = 10;
/** Most hashtags and mentions one post may have (more reads as spam). */
export const POST_HASHTAGS_MAX = 30;
export const POST_MENTIONS_MAX = 20;

/** The line a shared post's link shows: under its caption, or as the title when it has none. */
export const postByline = (username: string): string => `Post from @${username}`;

/** Whether a link preview's description is that line, so the link is to a shared post. */
export const isPostByline = (text: string): boolean => /^Post from @\S+$/.test(text);

/** The kinds people make with the Composer. Live announcements and replays have their own flows. */
export const COMPOSABLE_POST_TYPES = ["text", "image", "carousel", "video"] as const;
export type ComposablePostType = (typeof COMPOSABLE_POST_TYPES)[number];

export function isComposablePostType(type: PostType): type is ComposablePostType {
  return (COMPOSABLE_POST_TYPES as readonly string[]).includes(type);
}

/** The type the Composer sends for this many images (or a video). */
export function postTypeFor(imageCount: number, hasVideo = false): ComposablePostType {
  if (hasVideo) return "video";
  if (imageCount === 0) return "text";
  return imageCount === 1 ? "image" : "carousel";
}

/** Why `text` (already trimmed) can't be a post's text, or null when it can. */
export function postTextProblem(type: PostType, text: string): string | null {
  if (type === "text" && text === "") return "Write something first.";
  if (postTextLength(text) > POST_TEXT_MAX) return `Posts can be up to ${POST_TEXT_MAX.toLocaleString("en-US")} characters.`;
  if (extractHashtags(text).length > POST_HASHTAGS_MAX) return `Use up to ${POST_HASHTAGS_MAX} hashtags.`;
  if (extractMentions(text).length > POST_MENTIONS_MAX) return `Mention up to ${POST_MENTIONS_MAX} people.`;
  return null;
}

/**
 * Why this can't be posted as `type`, or null when it can. `text` is trimmed; `mediaCount`
 * is how many uploads it carries (images, or for `video` its one video: a video post has
 * no images).
 */
export function postContentProblem(type: PostType, text: string, mediaCount: number): string | null {
  const imageCount = mediaCount;
  if (!isComposablePostType(type)) return "That kind of post can't be made here.";
  if (type === "video" && mediaCount !== 1) return "A video post has one video and no images.";
  if (imageCount > POST_MEDIA_MAX) return `Add up to ${POST_MEDIA_MAX} images.`;
  if (type === "text" && imageCount !== 0) return "A text post has no images.";
  if (type === "image" && imageCount !== 1) return "An image post has one image.";
  if (type === "carousel" && imageCount < 2) return "A carousel has 2 to 10 images.";
  return postTextProblem(type, text);
}
