// Writing the Following feed (`feed_items`). Every job here runs on the feedPool
// workpool (feed/pool.ts) and is safe to run twice. The rows only say where a post was
// delivered; feed.following asks the visibility rules again for every row it reads,
// so a job that runs late (or a row it leaves behind) can never show a post to someone
// who may not see it.
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { authorAccess, canViewPostWith, isFollowing } from "../lib/visibility";
import { feedPool } from "./pool";

/** Followers delivered to per fan-out job; a bigger audience reschedules itself. */
export const FANOUT_BATCH = 500;
/** Rows deleted per cleanup job. */
export const CLEANUP_BATCH = 500;
/** How many of an author's posts a new follower gets. */
export const BACKFILL_POSTS = 20;
/** How far back a backfill looks for those (past private and deleted posts). */
const BACKFILL_SCAN = 200;

const isGone = (post: Doc<"posts">) => post.deletedAt !== undefined || post.status === "removed";

/** Puts `post` in `userId`'s feed unless it is already there. */
async function deliver(ctx: MutationCtx, post: Doc<"posts">, userId: Id<"users">): Promise<void> {
  // A row's `createdAt` is its post's, so this reads only the rows of posts made in the
  // same millisecond: nearly always none or one.
  const sameTime = ctx.db
    .query("feed_items")
    .withIndex("by_user_and_created", (q) => q.eq("userId", userId).eq("createdAt", post.createdAt));
  for await (const row of sameTime) {
    if (row.postId === post._id) return;
  }
  await ctx.db.insert("feed_items", { userId, postId: post._id, authorId: post.authorId, createdAt: post.createdAt });
}

/**
 * Delivers a post: on the first run (no `cursor`) to its author, who always sees their
 * own; then, for a published post that isn't `private`, to the author's followers,
 * FANOUT_BATCH at a time, each batch queueing the next. The post is read again in each
 * batch, so a post deleted or made private meanwhile stops going out.
 */
export const fanOutPost = internalMutation({
  args: { postId: v.id("posts"), cursor: v.optional(v.string()) },
  handler: async (ctx, args): Promise<null> => {
    const post = await ctx.db.get("posts", args.postId);
    if (post === null || isGone(post)) return null;
    if (args.cursor === undefined) await deliver(ctx, post, post.authorId);
    if (post.status !== "published" || post.visibility === "private") return null;
    const batch = await ctx.db
      .query("follows")
      .withIndex("by_following", (q) => q.eq("followingId", post.authorId))
      .paginate({ numItems: FANOUT_BATCH, cursor: args.cursor ?? null });
    for (const row of batch.page) await deliver(ctx, post, row.followerId);
    if (!batch.isDone) {
      await feedPool.enqueueMutation(ctx, internal.feed.fanout.fanOutPost, {
        postId: post._id,
        cursor: batch.continueCursor,
      });
    }
    return null;
  },
});

/**
 * A new follow: puts the author's BACKFILL_POSTS newest posts the follower may see into
 * their feed. Does nothing if the follow has ended by the time it runs.
 */
export const backfill = internalMutation({
  args: { followerId: v.id("users"), authorId: v.id("users") },
  handler: async (ctx, args): Promise<null> => {
    const access = await authorAccess(ctx, args.followerId, args.authorId);
    if (!access.follows || !access.canViewContent) return null;
    const posts = await ctx.db
      .query("posts")
      .withIndex("by_author_and_created", (q) => q.eq("authorId", args.authorId))
      .order("desc")
      .take(BACKFILL_SCAN);
    const visible = posts.filter((post) => canViewPostWith(access, args.followerId, post)).slice(0, BACKFILL_POSTS);
    for (const post of visible) await deliver(ctx, post, args.followerId);
    return null;
  },
});

/**
 * A follow ended (unfollow, a block either way, an account going away): takes
 * `authorId`'s rows out of `userId`'s feed, CLEANUP_BATCH at a time. Stops if `userId`
 * follows `authorId` again by then: that follow's backfill owns their rows now.
 */
export const removeAuthorItems = internalMutation({
  args: { userId: v.id("users"), authorId: v.id("users") },
  handler: async (ctx, args): Promise<null> => {
    if (await isFollowing(ctx, args.userId, args.authorId)) return null;
    const rows = await ctx.db
      .query("feed_items")
      .withIndex("by_user_and_author", (q) => q.eq("userId", args.userId).eq("authorId", args.authorId))
      .take(CLEANUP_BATCH);
    for (const row of rows) await ctx.db.delete("feed_items", row._id);
    if (rows.length === CLEANUP_BATCH) {
      await feedPool.enqueueMutation(ctx, internal.feed.fanout.removeAuthorItems, args);
    }
    return null;
  },
});

/** A deleted or moderator-removed post: takes it out of every feed, CLEANUP_BATCH rows at a time. */
export const removePostItems = internalMutation({
  args: { postId: v.id("posts") },
  handler: async (ctx, args): Promise<null> => {
    const post = await ctx.db.get("posts", args.postId);
    if (post !== null && !isGone(post)) return null;
    const rows = await ctx.db
      .query("feed_items")
      .withIndex("by_post", (q) => q.eq("postId", args.postId))
      .take(CLEANUP_BATCH);
    for (const row of rows) await ctx.db.delete("feed_items", row._id);
    if (rows.length === CLEANUP_BATCH) {
      await feedPool.enqueueMutation(ctx, internal.feed.fanout.removePostItems, args);
    }
    return null;
  },
});
