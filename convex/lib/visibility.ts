// THE visibility rulebook. Every feature that shows someone's content (profiles, posts,
// feeds, search, hashtags, reposts, notifications, live) asks these helpers and never
// re-derives the rules. Pinned by visibility.test.ts (Review Focus 2).
//
// - A block, in either direction, hides content both ways. Only the profile header
//   stays visible to the blocker (users.getByUsername), so they can unblock.
// - A private account (`profiles.isPrivate`) shows its content to followers and the
//   owner only.
// - Muting never hides content; it only filters the muter's feeds and notifications.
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
 * Whether `viewer` (null when signed out) may see what `owner` shares: their posts,
 * lives, replays and follow lists. The owner always may. Nobody may when the owner is
 * deleted or has no username yet, or when the two are in a block. A private account's
 * content is for its followers.
 */
export async function canViewProfileContent(ctx: QueryCtx, viewer: Id<"users"> | null, owner: Id<"users">): Promise<boolean> {
  if (viewer === owner) return true;
  const [ownerRow, profile] = await Promise.all([ctx.db.get("users", owner), profileForUser(ctx, owner)]);
  if (ownerRow === null || ownerRow.status === "deleted" || profile === null) return false;
  if (viewer !== null && (await isBlockedEither(ctx, viewer, owner))) return false;
  if (!profile.isPrivate) return true;
  return viewer !== null && (await isFollowing(ctx, viewer, owner));
}

/**
 * Whether `viewer` (null when signed out) may see `post`.
 * - Deleted (`deletedAt`) or `removed`: nobody, not even the author.
 * - `processing` or `failed`: the author only.
 * - `published`: the author always; anyone else needs `canViewProfileContent`, and
 *   then `public` is open, `followers` needs a follow, `private` is the author's alone.
 */
export async function canViewPost(ctx: QueryCtx, viewer: Id<"users"> | null, post: VisibilityPost): Promise<boolean> {
  if (post.deletedAt !== undefined || post.status === "removed") return false;
  const isAuthor = viewer === post.authorId;
  if (post.status !== "published") return isAuthor;
  if (isAuthor) return true;
  if (post.visibility === "private") return false;
  if (!(await canViewProfileContent(ctx, viewer, post.authorId))) return false;
  if (post.visibility === "public") return true;
  return viewer !== null && (await isFollowing(ctx, viewer, post.authorId));
}
