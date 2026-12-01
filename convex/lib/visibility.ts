// THE visibility rulebook. Every feature that shows someone's content (profiles, posts,
// feeds, search, hashtags, reposts, notifications, live) asks these helpers and never
// re-derives the rules. Pinned by visibility.test.ts (Review Focus 2).
//
// - A block, in either direction, hides content both ways. Only the profile header
//   stays visible to the blocker (users.getByUsername), so they can unblock.
// - A private account (`profiles.isPrivate`) shows its content to followers and the
//   owner only.
// - Muting never hides content pages; it filters the muter's feeds, notifications,
//   comments and live chat (`hiddenAuthors`).
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { profileForUser } from "../profiles/view";
import type { PostStatus, PostVisibility } from "./validators";

/** The fields of a post the rules read. */
export type VisibilityPost = {
  authorId: Id<"users">;
  visibility: PostVisibility;
  status: PostStatus;
  deletedAt?: number;
};

export async function isFollowing(ctx: QueryCtx, follower: Id<"users">, following: Id<"users">): Promise<boolean> {
  const row = await ctx.db
    .query("follows")
    .withIndex("by_pair", (q) => q.eq("followerId", follower).eq("followingId", following))
    .first();
  return row !== null;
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
 *   `public` is open, `followers` needs a follow, `private` is the author's alone.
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

/** Whether `viewer` (null when signed out) may see `post`: `canViewPostWith` for one post. */
export async function canViewPost(ctx: QueryCtx, viewer: Id<"users"> | null, post: VisibilityPost): Promise<boolean> {
  if (post.deletedAt !== undefined || post.status === "removed") return false;
  if (viewer === post.authorId) return true;
  if (post.status !== "published" || post.visibility === "private") return false;
  return canViewPostWith(await authorAccess(ctx, viewer, post.authorId), viewer, post);
}
