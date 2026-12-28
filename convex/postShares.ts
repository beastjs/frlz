// Sharing an "Only you" post with people you follow who follow you back. The list is the
// author's alone: nobody else learns who is on it, or that it exists. Who may then open
// the post is lib/visibility.ts#isSharedWith. See posts/shares.ts for the rows.
import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { profileCard, requireOtherUser } from "./graph/people";
import { getCurrentUser, requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { enforceRateLimit } from "./lib/rateLimits";
import { hiddenAuthors, isFollowing, isSharedWith } from "./lib/visibility";
import { notify } from "./notifications/notify";
import { requireOwnLivePost } from "./posts/access";
import { toMediaTile } from "./posts/mediaTiles";
import { SHARE_PEOPLE_MAX } from "./posts/shareLimits";
import { shareOf, sharesOf } from "./posts/shares";
import type { SharedMediaTileView } from "./posts/types";
import { type ProfileView, vProfileView } from "./profiles/types";
import { searchTerms } from "./search/query";

/** People offered at once. */
const PEOPLE_LIMIT = 20;
/** Your newest follows looked through for people to offer before you search. */
const FOLLOW_SCAN = 200;
/** Name matches looked through for people you both follow. */
const SEARCH_SCAN = 100;

/** Why this post of yours can't be shared privately, or null when it can. */
function shareProblem(post: Doc<"posts">): string | null {
  if (post.repostOfId !== undefined || post.type === "live_announcement" || post.type === "replay") return "This post can't be shared privately.";
  if (post.status !== "published") return "You can share this once it has finished processing.";
  if (post.visibility !== "private") return "Only posts set to Only you can be shared this way.";
  return null;
}

/** Whether `userId` can be given access by `ownerId`: active, and each follows the other (which a block rules out). */
async function canReceive(ctx: QueryCtx, ownerId: Id<"users">, userId: Id<"users">): Promise<boolean> {
  if (!(await isFollowing(ctx, ownerId, userId)) || !(await isFollowing(ctx, userId, ownerId))) return false;
  return (await ctx.db.get("users", userId))?.status === "active";
}

/**
 * Lets `userId` open your "Only you" post, and tells them (`post_share`). Again changes
 * nothing. `VALIDATION` for a post that isn't "Only you", is still processing, or already
 * has SHARE_PEOPLE_MAX people. `FORBIDDEN` unless you follow each other, for any reason:
 * it never says that they blocked you.
 */
export const share = mutation({
  args: { postId: v.id("posts"), userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const post = await requireOwnLivePost(ctx, user, args.postId);
    const problem = shareProblem(post);
    if (problem !== null) return fail("VALIDATION", problem);
    const person = await requireOtherUser(ctx, user, args.userId);
    if (!(await canReceive(ctx, user._id, person._id))) return fail("FORBIDDEN", "You can share with people you follow who follow you back.");
    const existing = await shareOf(ctx, post._id, person._id);
    if (existing !== null) {
      if (await isSharedWith(ctx, person._id, post)) return null;
      // Left from before they last followed each other: start again.
      await ctx.db.delete("post_shares", existing._id);
    }
    if ((await sharesOf(ctx, post._id)).length >= SHARE_PEOPLE_MAX) {
      return fail("VALIDATION", `You can share a post with up to ${SHARE_PEOPLE_MAX} people.`);
    }
    await enforceRateLimit(ctx, "postShare", user._id);
    await ctx.db.insert("post_shares", { postId: post._id, ownerId: user._id, userId: person._id });
    await notify(ctx, { userId: person._id, type: "post_share", actorId: user._id, postId: post._id });
    return null;
  },
});

/** Ends `userId`'s access to your post at once. They aren't told. Harmless when they have none. */
export const unshare = mutation({
  args: { postId: v.id("posts"), userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const post = await requireOwnLivePost(ctx, user, args.postId);
    const row = await shareOf(ctx, post._id, args.userId);
    if (row !== null) await ctx.db.delete("post_shares", row._id);
    return null;
  },
});

/** The caller's own post, or null for anyone else's (however much of it they may see). */
async function ownPost(ctx: QueryCtx, postId: Id<"posts">): Promise<Doc<"posts"> | null> {
  const user = await getCurrentUser(ctx);
  const post = await ctx.db.get("posts", postId);
  return user !== null && post !== null && post.authorId === user._id && post.deletedAt === undefined ? post : null;
}

/** Who can open your "Only you" post now, or null when it isn't yours. */
export const list = query({
  args: { postId: v.id("posts") },
  returns: v.union(v.array(vProfileView), v.null()),
  handler: async (ctx, args): Promise<ProfileView[] | null> => {
    const post = await ownPost(ctx, args.postId);
    if (post === null) return null;
    const cards = await Promise.all((await sharesOf(ctx, post._id)).map(async ({ userId }) =>
      (await isSharedWith(ctx, userId, post)) ? await profileCard(ctx, userId, post.authorId) : null));
    return cards.filter((card) => card !== null);
  },
});

/**
 * People you could share your post with: you follow each other and they don't have it yet.
 * Without `q`, from your newest follows; with it, those whose name or username matches.
 * Null when the post isn't yours.
 */
export const people = query({
  args: { postId: v.id("posts"), q: v.string() },
  returns: v.union(v.array(vProfileView), v.null()),
  handler: async (ctx, args): Promise<ProfileView[] | null> => {
    const post = await ownPost(ctx, args.postId);
    if (post === null) return null;
    const ownerId = post.authorId;
    const terms = searchTerms(args.q);
    const candidates = terms === null
      ? (await ctx.db.query("follows").withIndex("by_follower", (q) => q.eq("followerId", ownerId)).order("desc").take(FOLLOW_SCAN))
        .map((follow) => follow.followingId)
      : (await ctx.db.query("profiles").withSearchIndex("search_text", (q) => q.search("searchText", terms).eq("active", true)).take(SEARCH_SCAN))
        .map((profile) => profile.userId);
    const offered = await Promise.all(candidates.map(async (userId) => {
      if (!(await canReceive(ctx, ownerId, userId)) || (await isSharedWith(ctx, userId, post))) return null;
      return userId;
    }));
    const cards = await Promise.all(offered.filter((userId) => userId !== null).slice(0, PEOPLE_LIMIT)
      .map((userId) => profileCard(ctx, userId, ownerId)));
    return cards.filter((card) => card !== null);
  },
});

/**
 * Photo and video posts others shared with the caller and that they may still open, last
 * shared first: "Shared with you" on their own Media tab. It takes no user, so nobody can
 * ask for anyone else's; signed out it is empty. Someone they muted is left out, as from
 * their notifications. A page can come back short while more follow.
 */
export const listMedia = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args): Promise<PaginationResult<SharedMediaTileView>> => {
    const viewer = await getCurrentUser(ctx);
    if (viewer === null) return { page: [], isDone: true, continueCursor: args.paginationOpts.cursor ?? "" };
    const hidden = hiddenAuthors(ctx, viewer._id);
    const result = await ctx.db
      .query("post_shares")
      .withIndex("by_user", (q) => q.eq("userId", viewer._id))
      .order("desc")
      .paginate(args.paginationOpts);
    const tiles = await Promise.all(result.page.map(async (row) => {
      const post = await ctx.db.get("posts", row.postId);
      if (post === null || (await hidden(post.authorId)) || !(await isSharedWith(ctx, viewer._id, post))) return null;
      const [tile, author] = await Promise.all([toMediaTile(ctx, post, viewer._id), profileCard(ctx, post.authorId, viewer._id)]);
      return tile === null || author === null ? null : { ...tile, sharedBy: author.username };
    }));
    return { ...result, page: tiles.filter((tile) => tile !== null) };
  },
});
