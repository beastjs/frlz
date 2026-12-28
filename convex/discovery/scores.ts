import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalMutation } from "../_generated/server";
import { postCommentCount } from "../comments/counters";
import { followCounter, followersKey } from "../graph/counters";
import { reactionTotal } from "../reactions/counters";
import { scoreReel } from "../reels/list";
import { repostCount } from "../reposts/counters";
import { baseScore, DISCOVERY_WINDOW_MS, HOUR_MS, QUALITY } from "./score";
import { discoveryVisibility } from "./visibility";

const BATCH_SIZE = 40;
const PRUNE_BATCH_SIZE = 200;
const scanArgs = { cursor: v.optional(v.string()), at: v.optional(v.number()) };

export const refreshPosts = internalMutation({
  args: scanArgs,
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const at = args.at ?? Date.now();
    const clock = await ctx.db.query("discovery_clock").withIndex("by_key", (q) => q.eq("key", "scores")).unique();
    const cutoff = Math.max(at, clock?.at ?? at) - DISCOVERY_WINDOW_MS;
    if (args.cursor === undefined) {
      if (clock === null) await ctx.db.insert("discovery_clock", { key: "scores", at });
      else if (clock.at < at) await ctx.db.patch("discovery_clock", clock._id, { at });
      await ctx.scheduler.runAfter(0, internal.discovery.scores.prunePosts, { at });
      await ctx.scheduler.runAfter(0, internal.reels.list.ageReels, { at });
    }
    const batch = await ctx.db.query("posts")
      .withIndex("by_visibility_and_status_and_created", (q) =>
        q.eq("visibility", "public").eq("status", "published").gt("createdAt", at - DISCOVERY_WINDOW_MS).lte("createdAt", at))
      .order("desc")
      .paginate({ cursor: args.cursor ?? null, numItems: BATCH_SIZE });
    const { post: isVisible } = discoveryVisibility(ctx, null);
    // Every count is read before anything is written: convex-test drops a write made while a
    // counter's query is still running.
    const scored = await Promise.all(batch.page.map(async (post) => {
      if (post.createdAt <= cutoff || !(await isVisible(post))) return null;
      const current = await ctx.db.query("post_scores").withIndex("by_post", (q) => q.eq("postId", post._id)).unique();
      if (current !== null && current.updatedAt > at) return null;
      const [reactions, comments, reposts] = await Promise.all([
        reactionTotal(ctx, post._id),
        postCommentCount(ctx, post._id),
        repostCount(ctx, post._id),
      ]);
      const fields = {
        baseScore: baseScore({ ageHours: (at - post.createdAt) / HOUR_MS, reactions, comments, reposts, quality: QUALITY }),
        updatedAt: at,
        expiresAt: post.createdAt + DISCOVERY_WINDOW_MS,
      };
      return { post, current, fields };
    }));
    await Promise.all(scored.filter((entry) => entry !== null).map(async ({ post, current, fields }) => {
      if (current === null) await ctx.db.insert("post_scores", { postId: post._id, ...fields });
      else await ctx.db.patch("post_scores", current._id, fields);
      if (post.type === "video") await scoreReel(ctx, post._id, fields.baseScore);
    }));
    if (!batch.isDone) await ctx.scheduler.runAfter(0, internal.discovery.scores.refreshPosts, { at, cursor: batch.continueCursor });
    return null;
  },
});

export const prunePosts = internalMutation({
  args: { at: v.number() },
  returns: v.null(),
  handler: async (ctx, { at }) => {
    const expired = await ctx.db.query("post_scores")
      .withIndex("by_expiry", (q) => q.lte("expiresAt", at)).take(PRUNE_BATCH_SIZE);
    await Promise.all(expired.map((row) => ctx.db.delete("post_scores", row._id)));
    if (expired.length === PRUNE_BATCH_SIZE) await ctx.scheduler.runAfter(0, internal.discovery.scores.prunePosts, { at });
    return null;
  },
});

export const refreshCreators = internalMutation({
  args: scanArgs,
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const at = args.at ?? Date.now();
    const batch = await ctx.db.query("profiles").withIndex("by_user").paginate({ cursor: args.cursor ?? null, numItems: BATCH_SIZE });
    await Promise.all(batch.page.map(async (profile) => {
      const [user, current] = await Promise.all([
        ctx.db.get("users", profile.userId),
        ctx.db.query("creator_scores").withIndex("by_user", (q) => q.eq("userId", profile.userId)).unique(),
      ]);
      if (current !== null && current.updatedAt > at) return;
      if (user?.status !== "active" || profile.isPrivate) {
        if (current !== null) await ctx.db.delete("creator_scores", current._id);
        return;
      }
      const followers = Math.max(0, await followCounter.count(ctx, followersKey(profile.userId)));
      if (current === null) await ctx.db.insert("creator_scores", { userId: profile.userId, followers, updatedAt: at });
      else if (current.followers !== followers) await ctx.db.patch("creator_scores", current._id, { followers, updatedAt: at });
    }));
    if (!batch.isDone) await ctx.scheduler.runAfter(0, internal.discovery.scores.refreshCreators, { at, cursor: batch.continueCursor });
    return null;
  },
});
