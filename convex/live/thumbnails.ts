// Session thumbnails at /img/ (Task 13 carry). A thumbnail of a restricted session (not
// public, or on a private account) is served only with a capability token, the same
// HMAC scheme as post images (media/tokens.ts); a public session's thumbnail is an
// ordinary image. One asset could back several sessions, so the rule is per asset: it
// needs a token while any session using it is restricted, and every URL handed out
// follows that same rule, so a URL always matches what /img/ will accept.
//
// Callers give a thumbnail URL only to viewers sessionAccess grants: the URL is the
// permission.
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { imageUrl, postImageUrl } from "../media/assets";
import { profileForUser } from "../profiles/view";

/** How many sessions sharing one thumbnail are checked (a creator reusing an image). */
const SESSIONS_PER_THUMBNAIL = 20;

/** True when `assetId` is the thumbnail of a session that isn't public on a public account. */
export async function thumbnailNeedsToken(ctx: QueryCtx, assetId: Id<"media_assets">): Promise<boolean> {
  const sessions = await ctx.db
    .query("live_stream_sessions")
    .withIndex("by_thumbnail", (q) => q.eq("thumbnailAssetId", assetId))
    .take(SESSIONS_PER_THUMBNAIL);
  if (sessions.some((session) => session.visibility !== "public")) return true;
  const creators = [...new Set(sessions.map((session) => session.creatorId))];
  const profiles = await Promise.all(creators.map((creatorId) => profileForUser(ctx, creatorId)));
  return profiles.some((profile) => profile === null || profile.isPrivate);
}

/** True when `assetId` is some broadcast's thumbnail. */
export async function isSessionThumbnail(ctx: QueryCtx, assetId: Id<"media_assets">): Promise<boolean> {
  const session = await ctx.db
    .query("live_stream_sessions")
    .withIndex("by_thumbnail", (q) => q.eq("thumbnailAssetId", assetId))
    .first();
  return session !== null;
}

/**
 * Why `assetId` can't be a broadcast thumbnail, or null when it can (Task 15 review M3).
 * Each image follows one rule at /img/: an avatar or cover is public, a post's image and a
 * restricted broadcast's thumbnail need their token. Sharing one image would let one rule
 * override the other, so an image already used as the creator's avatar or cover, or in a
 * post, can't also be a thumbnail (and live/thumbnails' `isSessionThumbnail` keeps a
 * thumbnail from becoming an avatar or cover).
 */
export async function thumbnailImageProblem(ctx: QueryCtx, creatorId: Id<"users">, assetId: Id<"media_assets">): Promise<string | null> {
  const [profile, attachment] = await Promise.all([
    profileForUser(ctx, creatorId),
    ctx.db
      .query("post_media")
      .withIndex("by_asset", (q) => q.eq("assetId", assetId))
      .first(),
  ]);
  if (profile !== null && (profile.avatarAssetId === assetId || profile.coverAssetId === assetId)) {
    return "That image is your profile photo or cover. Upload a separate thumbnail.";
  }
  if (attachment !== null) return "That image is in one of your posts. Upload a separate thumbnail.";
  return null;
}

/** The thumbnail's URL for a viewer allowed to see the session: tokened when restricted. */
export async function sessionThumbnailUrl(ctx: QueryCtx, assetId: Id<"media_assets"> | undefined): Promise<string | null> {
  if (assetId === undefined) return null;
  return (await thumbnailNeedsToken(ctx, assetId)) ? await postImageUrl(ctx, assetId) : await imageUrl(ctx, assetId);
}
