import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import type { FollowRequestCard, Relationship } from "./follows/types";
import { followCounter, followersKey, followingKey } from "./graph/counters";
import { createFollow, followRequestRow, removeFollow, removeFollowRequest } from "./graph/follows";
import { isListable, profileCard, requireOtherUser } from "./graph/people";
import { getCurrentUser, requireSignedIn, requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { enforceRateLimit } from "./lib/rateLimits";
import { canViewProfileContent, hasBlocked, isBlockedEither, isFollowing } from "./lib/visibility";
import { notify } from "./notifications/notify";
import type { ProfileView } from "./profiles/types";
import { profileForUser } from "./profiles/view";

/**
 * Follows `userId`. A public account is followed at once (`following`); a private one
 * gets a follow request it can accept or decline (`requested`). Following again, or
 * asking again, changes nothing. `VALIDATION` for yourself, `NOT_FOUND` for a deleted
 * account or one without a username, and for one that has blocked you (you mustn't learn
 * of the block); `BLOCKED` when you have blocked them. They are told (`follow`, or
 * `follow_request` for a new request).
 */
export const follow = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args): Promise<{ status: "following" | "requested" }> => {
    const user = await requireUser(ctx);
    const target = await requireOtherUser(ctx, user, args.userId);
    const profile = await profileForUser(ctx, target._id);
    if (profile === null) return fail("NOT_FOUND");
    if (await hasBlocked(ctx, user._id, target._id)) return fail("BLOCKED");
    if (await hasBlocked(ctx, target._id, user._id)) return fail("NOT_FOUND");
    if (await isFollowing(ctx, user._id, target._id)) return { status: "following" };
    const request = await followRequestRow(ctx, user._id, target._id);
    if (request === null) await enforceRateLimit(ctx, "follow", user._id);
    if (profile.isPrivate) {
      if (request === null) {
        await ctx.db.insert("follow_requests", { fromId: user._id, toId: target._id, createdAt: Date.now() });
        await notify(ctx, { userId: target._id, type: "follow_request", actorId: user._id });
      }
      return { status: "requested" };
    }
    // A request left from when the account was private is answered by following.
    if (request !== null) await ctx.db.delete("follow_requests", request._id);
    if (await createFollow(ctx, user._id, target._id)) {
      await notify(ctx, { userId: target._id, type: "follow", actorId: user._id });
    }
    return { status: "following" };
  },
});

/** Stops following `userId`, if you do. A private account then needs a new request. */
export const unfollow = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    await removeFollow(ctx, user._id, args.userId);
    return null;
  },
});

/** Withdraws your pending request to follow `userId`, if there is one. */
export const cancelRequest = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    await removeFollowRequest(ctx, user._id, args.userId);
    return null;
  },
});

/**
 * Accepts or declines a request to follow you. Either way the request is gone;
 * accepting starts the follow (unless the asker's account has since been deleted), which
 * runs onFollowCreated like any follow, and tells the asker (`follow_accepted`).
 * `NOT_FOUND` when the request no longer exists, `FORBIDDEN` when it isn't to you.
 */
export const respondToRequest = mutation({
  args: { requestId: v.id("follow_requests"), accept: v.boolean() },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const request = await ctx.db.get("follow_requests", args.requestId);
    if (request === null) return fail("NOT_FOUND");
    if (request.toId !== user._id) return fail("FORBIDDEN");
    await ctx.db.delete("follow_requests", request._id);
    if (args.accept) {
      const asker = await ctx.db.get("users", request.fromId);
      if (asker !== null && asker.status !== "deleted" && (await createFollow(ctx, request.fromId, user._id))) {
        await notify(ctx, { userId: request.fromId, type: "follow_accepted", actorId: user._id });
      }
    }
    return null;
  },
});

/** How many people follow `userId` and how many they follow. Public. */
export const counts = query({
  args: { userId: v.id("users") },
  handler: async (ctx, args): Promise<{ followers: number; following: number }> => {
    const [followers, following] = await Promise.all([
      followCounter.count(ctx, followersKey(args.userId)),
      followCounter.count(ctx, followingKey(args.userId)),
    ]);
    return { followers: Math.max(0, followers), following: Math.max(0, following) };
  },
});

/**
 * How you and `userId` are connected (see `RelationshipState`), and whether you may see
 * their content: the profile page decides what to show from this alone. Signed out,
 * it's `none`, with content only for a public account.
 */
export const relationship = query({
  // requestId separates fresh subscriptions in the client cache. Only auth decides access.
  args: { userId: v.id("users"), requestId: v.optional(v.number()) },
  handler: async (ctx, args): Promise<Relationship> => {
    const viewer = await getCurrentUser(ctx);
    if (viewer === null) return { state: "none", canViewContent: await canViewProfileContent(ctx, null, args.userId) };
    if (viewer._id === args.userId) return { state: "self", canViewContent: true };
    // Only the blocker learns about a block: to the blocked side the account reads as
    // unavailable, as `users.getByUsername`'s null does.
    if (await hasBlocked(ctx, viewer._id, args.userId)) return { state: "blocked", canViewContent: false };
    if (await hasBlocked(ctx, args.userId, viewer._id)) return { state: "none", canViewContent: false };
    const [following, followedBy, request, canViewContent] = await Promise.all([
      isFollowing(ctx, viewer._id, args.userId),
      isFollowing(ctx, args.userId, viewer._id),
      followRequestRow(ctx, viewer._id, args.userId),
      canViewProfileContent(ctx, viewer._id, args.userId),
    ]);
    const state = following
      ? followedBy
        ? "mutual"
        : "following"
      : request !== null
        ? "requested"
        : followedBy
          ? "follows_you"
          : "none";
    return { state, canViewContent };
  },
});

/**
 * The viewer (null when signed out) for a list of `userId`'s follows. `NOT_FOUND` when
 * the account is deleted or has no username, and when it has blocked the viewer (who
 * mustn't learn of the block); `FORBIDDEN` when its content is otherwise hidden from the
 * viewer (a private account you don't follow, or one you blocked).
 */
async function requireListAccess(ctx: QueryCtx, userId: Id<"users">): Promise<Doc<"users"> | null> {
  const [owner, profile] = await Promise.all([ctx.db.get("users", userId), profileForUser(ctx, userId)]);
  if (owner === null || owner.status === "deleted" || profile === null) return fail("NOT_FOUND");
  const viewer = await getCurrentUser(ctx);
  if (viewer !== null && viewer._id !== userId) {
    const [viewerBlocked, ownerBlocked] = await Promise.all([
      hasBlocked(ctx, viewer._id, userId),
      hasBlocked(ctx, userId, viewer._id),
    ]);
    if (viewerBlocked) return fail("FORBIDDEN");
    if (ownerBlocked) return fail("NOT_FOUND");
  }
  if (!(await canViewProfileContent(ctx, viewer?._id ?? null, userId))) return fail("FORBIDDEN");
  return viewer;
}

/** Profile cards for `ids` as `viewer` sees them, leaving out anyone in a block with the viewer. */
async function visibleCards(ctx: QueryCtx, ids: Id<"users">[], viewer: Doc<"users"> | null): Promise<ProfileView[]> {
  const cards = await Promise.all(
    ids.map(async (id) => {
      if (viewer !== null && id !== viewer._id && (await isBlockedEither(ctx, viewer._id, id))) return null;
      return await profileCard(ctx, id, viewer?._id ?? null);
    }),
  );
  return cards.filter((card) => card !== null);
}

/** Who follows `userId`, newest first. Public for public accounts. */
export const listFollowers = query({
  args: { userId: v.id("users"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args): Promise<PaginationResult<ProfileView>> => {
    const viewer = await requireListAccess(ctx, args.userId);
    const result = await ctx.db
      .query("follows")
      .withIndex("by_following_and_created", (q) => q.eq("followingId", args.userId))
      .order("desc")
      .paginate(args.paginationOpts);
    const page = await visibleCards(
      ctx,
      result.page.map((row) => row.followerId),
      viewer,
    );
    return { ...result, page };
  },
});

/** Who `userId` follows, newest first. Public for public accounts. */
export const listFollowing = query({
  args: { userId: v.id("users"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args): Promise<PaginationResult<ProfileView>> => {
    const viewer = await requireListAccess(ctx, args.userId);
    const result = await ctx.db
      .query("follows")
      .withIndex("by_follower", (q) => q.eq("followerId", args.userId))
      .order("desc")
      .paginate(args.paginationOpts);
    const page = await visibleCards(
      ctx,
      result.page.map((row) => row.followingId),
      viewer,
    );
    return { ...result, page };
  },
});

/** Requests `hasPendingRequests` looks through, newest first, for one still showing. */
const PENDING_SCAN = 50;

/**
 * Whether anyone is waiting for you to answer a follow request (the profile's Requests
 * button). A bounded read: it checks your newest requests for one `listRequests` would
 * show, skipping those from accounts since deleted.
 */
export const hasPendingRequests = query({
  args: {},
  handler: async (ctx): Promise<boolean> => {
    const user = await requireSignedIn(ctx);
    const rows = await ctx.db
      .query("follow_requests")
      .withIndex("by_to", (q) => q.eq("toId", user._id))
      .order("desc")
      .take(PENDING_SCAN);
    for (const row of rows) {
      if (await isListable(ctx, row.fromId)) return true;
    }
    return false;
  },
});

/** The requests to follow you that you haven't answered, newest first. */
export const listRequests = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args): Promise<PaginationResult<FollowRequestCard>> => {
    const user = await requireSignedIn(ctx);
    const result = await ctx.db
      .query("follow_requests")
      .withIndex("by_to", (q) => q.eq("toId", user._id))
      .order("desc")
      .paginate(args.paginationOpts);
    const cards = await Promise.all(
      result.page.map(async (row) => {
        const card = await profileCard(ctx, row.fromId, user._id);
        return card === null ? null : { ...card, requestId: row._id };
      }),
    );
    return { ...result, page: cards.filter((card) => card !== null) };
  },
});
