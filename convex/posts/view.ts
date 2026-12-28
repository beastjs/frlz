// Turning a posts row into the PostView every query returns.
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { bookmarkOf } from "../bookmarks/read";
import { postCommentCount } from "../comments/counters";
import { profileCard } from "../graph/people";
import type { LinkPreview } from "../lib/linkPreviews";
import { type AuthorAccess, authorAccessCache, canViewPostWith } from "../lib/visibility";
import { sessionAccess } from "../live/access";
import { sessionThumbnailUrl } from "../live/thumbnails";
import { postImageUrl } from "../media/assets";
import { reactionTotal } from "../reactions/counters";
import { reactionOf } from "../reactions/read";
import { repostCount } from "../reposts/counters";
import { repostOf } from "../reposts/read";
import { POST_MEDIA_MAX } from "./rules";
import { shareOf, sharesOf } from "./shares";
import type { LivePostInfo, PostMediaView, PostView } from "./types";
import { videoViewOf } from "./video";

/** An "Only you" post's image addresses are each viewer's own, checked whenever one is opened (media/tokens.ts). */
export async function mediaFor(ctx: QueryCtx, post: Doc<"posts">, viewerId: Id<"users"> | null): Promise<PostMediaView[]> {
  if (post.visibility === "private" && viewerId === null) return [];
  const reader = post.visibility === "private" && viewerId !== null ? ({ userId: viewerId, as: "viewer" } as const) : undefined;
  const rows = await ctx.db
    .query("post_media")
    .withIndex("by_post", (q) => q.eq("postId", post._id))
    .take(POST_MEDIA_MAX);
  rows.sort((a, b) => a.order - b.order);
  return await Promise.all(rows.map(async (row) => ({ assetId: row.assetId, url: await postImageUrl(ctx, row.assetId, reader) })));
}

/** Whether an "Only you" post is shared, as far as this viewer may know: its author the number, a person it is shared with that it is. */
async function sharingFor(
  ctx: QueryCtx,
  post: Doc<"posts">,
  viewerId: Id<"users"> | null,
): Promise<Pick<PostView, "sharedWithCount" | "sharedWithViewer">> {
  if (post.visibility !== "private" || viewerId === null) return {};
  if (viewerId === post.authorId) return { sharedWithCount: (await sharesOf(ctx, post._id)).length };
  return (await shareOf(ctx, post._id, viewerId)) === null ? {} : { sharedWithViewer: true };
}

async function linkPreviewFor(ctx: QueryCtx, preview: NonNullable<Doc<"posts">["linkPreview"]>): Promise<LinkPreview> {
  const { imageId, ...metadata } = preview;
  return { ...metadata, imageUrl: imageId === undefined ? null : await ctx.storage.getUrl(imageId) };
}

/** A live announcement's or replay's broadcast, for its card. */
async function liveFor(
  ctx: QueryCtx,
  sessionId: Id<"live_stream_sessions">,
  viewerId: Id<"users"> | null,
  access: AccessFor,
): Promise<LivePostInfo | null> {
  const session = await ctx.db.get("live_stream_sessions", sessionId);
  if (session === null) return null;
  let thumbnailUrl: string | null = null;
  if (session.thumbnailAssetId !== undefined) {
    const [viewer, creatorAccess] = await Promise.all([
      viewerId === null ? null : ctx.db.get("users", viewerId),
      access(session.creatorId),
    ]);
    if ((await sessionAccess(ctx, viewer, session, { access: creatorAccess })).kind === "granted") {
      thumbnailUrl = await sessionThumbnailUrl(ctx, session.thumbnailAssetId);
    }
  }
  return {
    sessionId: session._id,
    title: session.title,
    status: session.status,
    thumbnailUrl,
    startedAt: session.startedAt ?? null,
    endedAt: session.endedAt ?? null,
    replayStatus: session.replayStatus ?? null,
  };
}

/** Per-author access for one viewer (`authorAccessCache`): lists pass theirs so each author is read once per page. */
export type AccessFor = (authorId: Id<"users">) => Promise<AuthorAccess>;

/**
 * Whether a repost may show `original` to `viewerId`: it still exists and is published
 * and public, and the viewer may see it (no block either way, a private account they
 * follow, ...). Anything else is "Post unavailable", for any reason.
 */
async function showsThroughRepost(original: Doc<"posts"> | null, viewerId: Id<"users"> | null, access: AccessFor): Promise<boolean> {
  if (original === null || original.repostOfId !== undefined) return false;
  if (original.status !== "published" || original.visibility !== "public") return false;
  return canViewPostWith(await access(original.authorId), viewerId, original);
}

/**
 * `post` as `viewerId` sees it, or null when its author has no profile card (deleted, or
 * no username). Call it only after `canViewPost` / `canViewPostWith` said yes: the media
 * URLs it builds are the permission to load the images. A repost's view carries its
 * original's in `repostOf` (null when unavailable); its own counts are zeros, since
 * every action on a repost card acts on the original. `access` is the caller's
 * per-author cache, when it has one.
 */
export async function toPostView(
  ctx: QueryCtx,
  post: Doc<"posts">,
  viewerId: Id<"users"> | null,
  access: AccessFor = authorAccessCache(ctx, viewerId),
): Promise<PostView | null> {
  if (post.repostOfId !== undefined) {
    const [author, original] = await Promise.all([profileCard(ctx, post.authorId, viewerId), ctx.db.get("posts", post.repostOfId)]);
    if (author === null) return null;
    const shown = (await showsThroughRepost(original, viewerId, access)) ? await toPostView(ctx, original!, viewerId, access) : null;
    return {
      postId: post._id,
      type: post.type,
      text: null,
      visibility: post.visibility,
      status: post.status,
      createdAt: post.createdAt,
      editedAt: null,
      author,
      media: [],
      counts: { reactions: 0, comments: 0, reposts: 0 },
      bookmarked: false,
      viewerReposted: false,
      repostOf: shown,
    };
  }

  // The reaction total only (the per-type split is reactions.summary's); the viewer's own
  // reaction, bookmark and repost are one indexed lookup each, and only when signed in.
  const [author, media, reactions, comments, reposts, own, bookmark, reposted, live, linkPreview, sharing] = await Promise.all([
    profileCard(ctx, post.authorId, viewerId),
    mediaFor(ctx, post, viewerId),
    reactionTotal(ctx, post._id),
    postCommentCount(ctx, post._id),
    repostCount(ctx, post._id),
    viewerId === null ? null : reactionOf(ctx, post._id, viewerId),
    viewerId === null ? null : bookmarkOf(ctx, viewerId, post._id),
    viewerId === null ? null : repostOf(ctx, viewerId, post._id),
    post.liveSessionId === undefined ? undefined : liveFor(ctx, post.liveSessionId, viewerId, access),
    post.linkPreview === undefined ? undefined : linkPreviewFor(ctx, post.linkPreview),
    sharingFor(ctx, post, viewerId),
  ]);
  // A video post's one asset is its video, not an image: it has no image URL.
  const video = post.type === "video" ? await videoViewOf(ctx, post._id) : undefined;
  if (author === null) return null;
  return {
    postId: post._id,
    type: post.type,
    text: post.text ?? null,
    ...(linkPreview === undefined ? {} : { linkPreview }),
    visibility: post.visibility,
    status: post.status,
    createdAt: post.createdAt,
    editedAt: post.editedAt ?? null,
    author,
    media: post.type === "video" ? [] : media,
    counts: { reactions, comments, reposts },
    ...(own === null ? {} : { viewerReaction: own.type }),
    bookmarked: bookmark !== null,
    viewerReposted: reposted !== null,
    ...sharing,
    ...(live === undefined ? {} : { live }),
    ...(video === undefined ? {} : { video }),
  };
}
