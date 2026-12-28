// The profile's Media tab: a post as one square of the grid. Lighter than a PostView (no
// counts, author or viewer state): the tile only links to the post.
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { MediaTileView } from "./types";
import { videoViewOf } from "./video";
import { mediaFor } from "./view";

/**
 * How many of an author's posts one page may read while it looks for media, so a profile
 * of mostly text can't run into the query's limits. A page cut short here comes back with
 * fewer tiles, and the next one carries on; Convex also asks for it to be split in two,
 * which the client does (src/lib/convex/paginated.ts).
 */
export const MEDIA_SCAN_MAX = 1_000;

/**
 * `post` as `viewerId`'s tile, or null when it isn't an image, carousel or video post.
 * Call it only after `canViewPostWith` or `isSharedWith` said yes: the image URL is the permission to load it.
 */
export async function toMediaTile(ctx: QueryCtx, post: Doc<"posts">, viewerId: Id<"users"> | null): Promise<MediaTileView | null> {
  const { type } = post;
  if (type !== "image" && type !== "carousel" && type !== "video") return null;
  const tile = { postId: post._id, type, processing: post.status === "processing", createdAt: post.createdAt };
  if (type === "video") {
    const video = await videoViewOf(ctx, post._id);
    return { ...tile, imageUrl: null, mediaCount: 1, durationSeconds: video?.durationSeconds ?? null };
  }
  const media = await mediaFor(ctx, post, viewerId);
  return { ...tile, imageUrl: media[0]?.url ?? null, mediaCount: media.length, durationSeconds: null };
}
