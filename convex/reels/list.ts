// Keeps the `reels` table in step with posts. Whatever publishes a post, changes its
// audience or takes it down calls `syncReel` after its own write. Recent reels rank by their
// Explore score, which discovery/scores.ts refreshes; past its window they rank by date.
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "../_generated/server";
import { baseScore, DISCOVERY_WINDOW_MS, HOUR_MS, QUALITY } from "../discovery/score";
import { isPublicOriginal } from "../discovery/visibility";
import { videoAssetOf } from "../posts/video";
import { isReelVideo } from "./rules";

const AGE_BATCH_SIZE = 200;

/** A post's row in Reels, or null when it isn't there. */
export async function reelOf(ctx: QueryCtx, postId: Id<"posts">): Promise<Doc<"reels"> | null> {
  return await ctx.db.query("reels").withIndex("by_post", (q) => q.eq("postId", postId)).unique();
}

/**
 * Whether a post belongs in Reels. Its author's account is left to the read: a private or
 * suspended account can change back, and its rows would have to follow.
 */
async function isReel(ctx: QueryCtx, post: Doc<"posts">): Promise<boolean> {
  if (post.type !== "video" || !isPublicOriginal(post)) return false;
  const asset = await videoAssetOf(ctx, post._id);
  return asset !== null && asset.status === "ready" && isReelVideo(asset);
}

/** Where a new row starts: as if nobody had reacted yet, until the next refresh scores it. */
function startingPlace(createdAt: number): Pick<Doc<"reels">, "fresh" | "rank"> {
  const age = Date.now() - createdAt;
  if (age >= DISCOVERY_WINDOW_MS) return { fresh: false, rank: createdAt };
  return { fresh: true, rank: baseScore({ ageHours: age / HOUR_MS, reactions: 0, comments: 0, reposts: 0, quality: QUALITY }) };
}

/** Puts the post in Reels, leaves it there or takes it out, by how it stands now. Safe to repeat. */
export async function syncReel(ctx: MutationCtx, postId: Id<"posts">): Promise<void> {
  const [post, row] = await Promise.all([ctx.db.get("posts", postId), reelOf(ctx, postId)]);
  if (post !== null && (await isReel(ctx, post))) {
    if (row === null) await ctx.db.insert("reels", { postId, createdAt: post.createdAt, ...startingPlace(post.createdAt) });
  } else if (row !== null) {
    await ctx.db.delete("reels", row._id);
  }
}

/** Ranks a recent post's reel by its new score. Nothing to do when the post isn't in Reels. */
export async function scoreReel(ctx: MutationCtx, postId: Id<"posts">, score: number): Promise<void> {
  const row = await reelOf(ctx, postId);
  if (row !== null) await ctx.db.patch("reels", row._id, { fresh: true, rank: score });
}

/** Moves reels past the discovery window to the older group, where they go by date. */
export const ageReels = internalMutation({
  args: { at: v.number() },
  returns: v.null(),
  handler: async (ctx, { at }): Promise<null> => {
    const aged = await ctx.db.query("reels")
      .withIndex("by_fresh_and_created", (q) => q.eq("fresh", true).lte("createdAt", at - DISCOVERY_WINDOW_MS))
      .take(AGE_BATCH_SIZE);
    await Promise.all(aged.map((row) => ctx.db.patch("reels", row._id, { fresh: false, rank: row.createdAt })));
    if (aged.length === AGE_BATCH_SIZE) await ctx.scheduler.runAfter(0, internal.reels.list.ageReels, { at });
    return null;
  },
});
