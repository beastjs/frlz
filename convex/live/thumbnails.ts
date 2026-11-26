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

/** The thumbnail's URL for a viewer allowed to see the session: tokened when restricted. */
export async function sessionThumbnailUrl(ctx: QueryCtx, assetId: Id<"media_assets"> | undefined): Promise<string | null> {
  if (assetId === undefined) return null;
  return (await thumbnailNeedsToken(ctx, assetId)) ? await postImageUrl(ctx, assetId) : await imageUrl(ctx, assetId);
}
