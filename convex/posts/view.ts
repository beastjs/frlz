// Turning a posts row into the PostView every query returns.
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { bookmarkOf } from "../bookmarks/read";
import { profileCard } from "../graph/people";
import { postImageUrl } from "../media/assets";
import { reactionTotal } from "../reactions/counters";
import { reactionOf } from "../reactions/read";
import { POST_MEDIA_MAX } from "./rules";
import type { PostMediaView, PostView } from "./types";

async function mediaFor(ctx: QueryCtx, postId: Id<"posts">): Promise<PostMediaView[]> {
  const rows = await ctx.db
    .query("post_media")
    .withIndex("by_post", (q) => q.eq("postId", postId))
    .take(POST_MEDIA_MAX);
  rows.sort((a, b) => a.order - b.order);
  return await Promise.all(rows.map(async (row) => ({ assetId: row.assetId, url: await postImageUrl(ctx, row.assetId) })));
}

/**
 * `post` as `viewerId` sees it, or null when its author has no profile card (deleted, or
 * no username). Call it only after `canViewPost` / `canViewPostWith` said yes: the media
 * URLs it builds are the permission to load the images.
 */
export async function toPostView(ctx: QueryCtx, post: Doc<"posts">, viewerId: Id<"users"> | null): Promise<PostView | null> {
  // The reaction total only (the per-type split is reactions.summary's); the viewer's own
  // reaction and bookmark are one indexed lookup each, and only when signed in.
  const [author, media, reactions, own, bookmark] = await Promise.all([
    profileCard(ctx, post.authorId, viewerId),
    mediaFor(ctx, post._id),
    reactionTotal(ctx, post._id),
    viewerId === null ? null : reactionOf(ctx, post._id, viewerId),
    viewerId === null ? null : bookmarkOf(ctx, viewerId, post._id),
  ]);
  if (author === null) return null;
  return {
    postId: post._id,
    type: post.type,
    text: post.text ?? null,
    visibility: post.visibility,
    status: post.status,
    createdAt: post.createdAt,
    editedAt: post.editedAt ?? null,
    author,
    media,
    counts: { reactions, comments: 0, reposts: 0 },
    ...(own === null ? {} : { viewerReaction: own.type }),
    bookmarked: bookmark !== null,
  };
}
