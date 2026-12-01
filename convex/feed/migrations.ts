// One-off data fixes for `feed_items`. Run from the dashboard or CLI, e.g.
//   bunx convex run feed/migrations:backfillFeeds '{"cursor": null}'
// Each run handles one batch and schedules the next, so it is safe on any table size and
// harmless to run again (fan-out never duplicates a row).
import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalMutation } from "../_generated/server";
import { enqueueFanOut } from "./pool";

const BATCH = 100;

/**
 * Fans out every post that is still up, for deployments that had posts and follows
 * before the Following feed existed (Task 10). Deleted, removed and private posts are
 * left to `fanOutPost` to judge.
 */
export const backfillFeeds = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args): Promise<null> => {
    const batch = await ctx.db.query("posts").paginate({ numItems: BATCH, cursor: args.cursor });
    for (const post of batch.page) {
      if (post.deletedAt === undefined && post.status !== "removed") await enqueueFanOut(ctx, post._id);
    }
    if (!batch.isDone) {
      await ctx.scheduler.runAfter(0, internal.feed.migrations.backfillFeeds, { cursor: batch.continueCursor });
    }
    return null;
  },
});
