// Whether an image may be shown by its plain /img/<assetId> URL, with no token. THE rule:
// media.servableImage serves its public branch from it, and it is used where an asset ID was copied somewhere
// (a chat message's avatar) and may since have become a post's image or a restricted
// broadcast's thumbnail, whose URL then needs a token and would show as a broken image.
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { thumbnailNeedsToken } from "../live/thumbnails";
import { imageUrl } from "./assets";

/** True when /img/<assetId> serves the image to anyone: it is on no post and isn't a restricted thumbnail. */
export async function isPublicImage(ctx: QueryCtx, assetId: Id<"media_assets">): Promise<boolean> {
  const attachment = await ctx.db
    .query("post_media")
    .withIndex("by_asset", (q) => q.eq("assetId", assetId))
    .first();
  if (attachment !== null) return false;
  return !(await thumbnailNeedsToken(ctx, assetId));
}

/** `imageUrl` for an image that is still public (`isPublicImage`), else null. */
export async function publicImageUrl(ctx: QueryCtx, assetId: Id<"media_assets"> | undefined): Promise<string | null> {
  if (assetId === undefined || !(await isPublicImage(ctx, assetId))) return null;
  return await imageUrl(ctx, assetId);
}
