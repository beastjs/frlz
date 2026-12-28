// THE visibility rulebook. Every feature that shows someone's content (profiles, posts,
// feeds, search, hashtags, reposts, notifications, live) asks these helpers and never
// re-derives the rules. Pinned by visibility.test.ts (Review Focus 2).
//
// - A block, in either direction, hides content both ways. Only the profile header
//   stays visible to the blocker (users.getByUsername), so they can unblock.
// - A private account (`profiles.isPrivate`) shows its content to followers and the
//   owner only.
// - An "Only you" post is its author's alone, and also opens for the people it was shared
//   with (`isSharedWith`) while they and the author follow each other. That is for opening
//   the one post: `canViewPostWith`, which lists use, leaves shared posts out, so no feed,
//   profile, hashtag, search or count can show one. Only a person's own bookmarks,
//   notifications and "Shared with you" media (postShares.listMedia) ask `isSharedWith` as well.
// - Muting never hides content pages; it filters the muter's feeds, notifications,
//   comments and live chat (`hiddenAuthors`).
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { profileForUser } from "../profiles/view";
import type { PostStatus, PostVisibility } from "./validators";

/** The fields of a post the rules read. */
export type VisibilityPost = {
  /** Without it, an "Only you" post is its author's alone. */
  _id?: Id<"posts">;
  authorId: Id<"users">;
  visibility: PostVisibility;
  status: PostStatus;
  deletedAt?: number;
};

async function followRow(ctx: QueryCtx, follower: Id<"users">, following: Id<"users">): Promise<Doc<"follows"> | null> {
  return await ctx.db
    .query("follows")
    .withIndex("by_pair", (q) => q.eq("followerId", follower).eq("followingId", following))
    .first();
}

export async function isFollowing(ctx: QueryCtx, follower: Id<"users">, following: Id<"users">): Promise<boolean> {
  return (await followRow(ctx, follower, following)) !== null;
}

/** True when `blocker` has blocked `blocked` (one direction only). */
export async function hasBlocked(ctx: QueryCtx, blocker: Id<"users">, blocked: Id<"users">): Promise<boolean> {
  const row = await ctx.db
    .query("blocks")
    .withIndex("by_pair", (q) => q.eq("blockerId", blocker).eq("blockedId", blocked))
    .first();
  return row !== null;
}

/** True when either user has blocked the other. */
export async function isBlockedEither(ctx: QueryCtx, a: Id<"users">, b: Id<"users">): Promise<boolean> {
  const [ab, ba] = await Promise.all([hasBlocked(ctx, a, b), hasBlocked(ctx, b, a)]);
  return ab || ba;
}

/** True when `muter` has muted `muted`. For filtering feeds and notifications only. */
export async function isMuted(ctx: QueryCtx, muter: Id<"users">, muted: Id<"users">): Promise<boolean> {
  const row = await ctx.db
    .query("muted_users")
    .withIndex("by_pair", (q) => q.eq("muterId", muter).eq("mutedId", muted))
    .first();
  return row !== null;
}

/**
 * For one viewer (null when signed out), whether an author's comments and chat
 * messages are hidden from them: blocked either way, or muted. Memoised per author for one function call.
 */
export function hiddenAuthors(ctx: QueryCtx, viewerId: Id<"users"> | null): (authorId: Id<"users">) => Promise<boolean> {
  const cache = new Map<Id<"users">, Promise<boolean>>();
  return (authorId) => {
    let hidden = cache.get(authorId);
    if (hidden === undefined) {
      hidden =
        viewerId === null || viewerId === authorId
          ? Promise.resolve(false)
          : Promise.all([isBlockedEither(ctx, viewerId, authorId), isMuted(ctx, viewerId, authorId)]).then(([blocked, muted]) => blocked || muted);
      cache.set(authorId, hidden);
    }
    return hidden;
  };
}

/**
 * What the posts rules need to know about one author, for one viewer (null when signed
 * out): read once, then `canViewPostWith` decides for each of that author's posts with no
 * more reads. Lists and feeds memoise it per author with `authorAccessCache`.
 * - `canViewContent`: `canViewProfileContent` (the owner always; nobody when the author
 *   is deleted or has no username, or the two are in a block; a private account's
 *   content is for its followers).
 * - `follows`: the viewer follows the author.
 * - `blocked`: either has blocked the other.
 */
export type AuthorAccess = { canViewContent: boolean; follows: boolean; blocked: boolean };

export async function authorAccess(ctx: QueryCtx, viewer: Id<"users"> | null, authorId: Id<"users">): Promise<AuthorAccess> {
  if (viewer === authorId) return { canViewContent: true, follows: false, blocked: false };
  const [authorRow, profile, follows, blocked] = await Promise.all([
    ctx.db.get("users", authorId),
    profileForUser(ctx, authorId),
    viewer === null ? false : isFollowing(ctx, viewer, authorId),
    viewer === null ? false : isBlockedEither(ctx, viewer, authorId),
  ]);
  const exists = authorRow !== null && authorRow.status !== "deleted" && profile !== null;
  const canViewContent = exists && !blocked && (!profile.isPrivate || follows);
  return { canViewContent, follows, blocked };
}

/**
 * `authorAccess` for one viewer, memoised per author for the life of one function call
 * (a list, a feed page). Never keep it across calls: follows and blocks change.
 */
export function authorAccessCache(ctx: QueryCtx, viewer: Id<"users"> | null): (authorId: Id<"users">) => Promise<AuthorAccess> {
  const cache = new Map<Id<"users">, Promise<AuthorAccess>>();
  return (authorId) => {
    let access = cache.get(authorId);
    if (access === undefined) {
      access = authorAccess(ctx, viewer, authorId);
      cache.set(authorId, access);
    }
    return access;
  };
}

/**
 * Whether `viewer` (null when signed out) may see what `owner` shares: their posts,
 * lives, replays and follow lists. See `AuthorAccess.canViewContent`.
 */
export async function canViewProfileContent(ctx: QueryCtx, viewer: Id<"users"> | null, owner: Id<"users">): Promise<boolean> {
  return (await authorAccess(ctx, viewer, owner)).canViewContent;
}

/**
 * Whether `viewer` (null when signed out) may see `post`, given `access` =
 * `authorAccess(ctx, viewer, post.authorId)` (for that author: the caller's job).
 * - Deleted (`deletedAt`) or `removed`: nobody, not even the author.
 * - `processing` or `failed`: the author only.
 * - `published`: the author always; anyone else needs `canViewContent`, and then
 *   `public` is open, `followers` needs a follow, `private` is the author's alone. A
 *   shared one stays out here on purpose: see `isSharedWith`.
 */
export function canViewPostWith(access: AuthorAccess, viewer: Id<"users"> | null, post: VisibilityPost): boolean {
  if (post.deletedAt !== undefined || post.status === "removed") return false;
  const isAuthor = viewer === post.authorId;
  if (post.status !== "published") return isAuthor;
  if (isAuthor) return true;
  if (post.visibility === "private" || !access.canViewContent) return false;
  if (post.visibility === "public") return true;
  return viewer !== null && access.follows;
}

/**
 * Whether `post` is an "Only you" post its author shared with `viewer`, and that still
 * counts: published, each follows the other, no block either way, and shared since both
 * follows began. So unfollowing or blocking ends it at once, and following again never
 * brings it back, even before the row is cleaned up (posts/shares.ts#endSharesBetween).
 */
export async function isSharedWith(ctx: QueryCtx, viewer: Id<"users"> | null, post: VisibilityPost): Promise<boolean> {
  const { _id: postId, authorId } = post;
  if (viewer === null || viewer === authorId || postId === undefined) return false;
  if (post.visibility !== "private" || post.status !== "published" || post.deletedAt !== undefined) return false;
  const share = await ctx.db
    .query("post_shares")
    .withIndex("by_post_and_user", (q) => q.eq("postId", postId).eq("userId", viewer))
    .unique();
  if (share === null) return false;
  const [access, theirs, authors] = await Promise.all([
    authorAccess(ctx, viewer, authorId),
    followRow(ctx, viewer, authorId),
    followRow(ctx, authorId, viewer),
  ]);
  if (!access.canViewContent || theirs === null || authors === null) return false;
  return share._creationTime > theirs._creationTime && share._creationTime > authors._creationTime;
}

/**
 * Whether `viewer` (null when signed out) may open `post`: `canViewPostWith` for one post,
 * and an "Only you" post shared with them (`isSharedWith`).
 */
export async function canViewPost(ctx: QueryCtx, viewer: Id<"users"> | null, post: VisibilityPost): Promise<boolean> {
  if (post.deletedAt !== undefined || post.status === "removed") return false;
  if (viewer === post.authorId) return true;
  if (post.status !== "published") return false;
  if (post.visibility === "private") return await isSharedWith(ctx, viewer, post);
  return canViewPostWith(await authorAccess(ctx, viewer, post.authorId), viewer, post);
}
