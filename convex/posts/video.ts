// Video posts (Task 16). A video post is written `processing` while Mux works on its upload,
// visible to its author only (lib/visibility.ts), and becomes `published` when the asset is
// ready (media/video.ts, from the webhook processor), or `failed` when it can't be. Only
// then is it counted, are its hashtags and mentions recorded, and does it go out to
// followers: everything a published post has, happens at publish, not at create.
//
// Playback is signed-only: no query returns the playback ID. posts.getVideoPlayback asks
// `videoPlaybackTarget` (which checks who may see the post again) for it, then signs tokens.
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internalQuery, type MutationCtx, type QueryCtx } from "../_generated/server";
import { enqueueFanOut } from "../feed/pool";
import { getCurrentUser } from "../lib/auth";
import { fail } from "../lib/errors";
import { canReadPost } from "./access";
import { playbackTokenSeconds } from "../live/rules";
import { syncReel } from "../reels/list";
import { postCounter, postsKey } from "./counters";
import { scheduleLinkPreview } from "./linkPreviews";
import { scheduleShareCard } from "./shareCardStore";
import type { PostVideoView } from "./types";
import { syncHashtags, syncMentions } from "./write";

/** The post a video asset is on (each asset is on one post at most), or null. */
export async function postOfAsset(ctx: QueryCtx, assetId: Id<"media_assets">): Promise<Doc<"posts"> | null> {
  const attachment = await ctx.db
    .query("post_media")
    .withIndex("by_asset", (q) => q.eq("assetId", assetId))
    .first();
  return attachment === null ? null : await ctx.db.get("posts", attachment.postId);
}

/** A post's video asset, or null when it has none. */
export async function videoAssetOf(ctx: QueryCtx, postId: Id<"posts">): Promise<Doc<"media_assets"> | null> {
  const attachment = await ctx.db
    .query("post_media")
    .withIndex("by_post", (q) => q.eq("postId", postId))
    .first();
  if (attachment === null) return null;
  const asset = await ctx.db.get("media_assets", attachment.assetId);
  return asset !== null && asset.kind === "video" ? asset : null;
}

/**
 * Everything a post gets when it becomes `published`: its count on the author's profile,
 * its hashtags and mentions, fan-out to followers' feeds (for its audience then), its
 * place in Reels when it qualifies, and its share card.
 * Shared by posts.create (a video Mux already finished) and `publishVideoPost`.
 */
export async function onPublished(ctx: MutationCtx, post: Doc<"posts">): Promise<void> {
  await syncHashtags(ctx, post, post.text ?? "");
  await syncMentions(ctx, post, post.text ?? "");
  await postCounter.inc(ctx, postsKey(post.authorId, post.visibility));
  await enqueueFanOut(ctx, post._id);
  await syncReel(ctx, post._id);
  await scheduleLinkPreview(ctx, post);
  await scheduleShareCard(ctx, post._id);
}

/**
 * The asset's post goes from `processing` to `published` (once: a repeated `ready` finds it
 * published and does nothing). A deleted or removed post stays as it is.
 */
export async function publishVideoPost(ctx: MutationCtx, assetId: Id<"media_assets">): Promise<boolean> {
  const post = await postOfAsset(ctx, assetId);
  if (post === null || post.deletedAt !== undefined || post.status !== "processing") return false;
  await ctx.db.patch("posts", post._id, { status: "published" });
  await onPublished(ctx, { ...post, status: "published" });
  return true;
}

/** The asset's post goes from `processing` to `failed`: still its author's alone, who may delete it. */
export async function failVideoPost(ctx: MutationCtx, assetId: Id<"media_assets">): Promise<boolean> {
  const post = await postOfAsset(ctx, assetId);
  if (post === null || post.deletedAt !== undefined || post.status !== "processing") return false;
  await ctx.db.patch("posts", post._id, { status: "failed" });
  return true;
}

/** A video post's card: how to size it. Never a playback ID. */
export async function videoViewOf(ctx: QueryCtx, postId: Id<"posts">): Promise<PostVideoView | null> {
  const asset = await videoAssetOf(ctx, postId);
  if (asset === null) return null;
  const ready = asset.status === "ready";
  return {
    aspectRatio: ready ? (asset.aspectRatio ?? null) : null,
    durationSeconds: ready ? (asset.durationSeconds ?? null) : null,
  };
}

/**
 * For posts.getVideoPlayback: the post's signed playback ID and how long its tokens last,
 * checked again as the caller (signed out included). `NOT_FOUND` for a post the caller
 * may not see, however it is hidden (so a hidden post's existence never leaks);
 * `VALIDATION` when it is not a video, or its video isn't ready (the author's processing
 * or failed post).
 */
export const videoPlaybackTarget = internalQuery({
  args: { postId: v.id("posts") },
  returns: v.object({
    playbackId: v.string(),
    expiresInSeconds: v.number(),
    assetId: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, args) => {
    const post = await ctx.db.get("posts", args.postId);
    const viewer = await getCurrentUser(ctx);
    if (post === null || !(await canReadPost(ctx, viewer, post))) return fail("NOT_FOUND");
    if (post.type !== "video" || post.repostOfId !== undefined) return fail("VALIDATION", "This post has no video.");
    const asset = await videoAssetOf(ctx, post._id);
    if (post.status !== "published" || asset === null || asset.status !== "ready" || asset.muxPlaybackId === undefined) {
      return fail("VALIDATION", "This video isn't ready yet.");
    }
    return {
      playbackId: asset.muxPlaybackId,
      expiresInSeconds: playbackTokenSeconds("on-demand", asset.durationSeconds),
      assetId: asset.muxAssetId ?? null,
    };
  },
});
