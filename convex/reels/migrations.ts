// One-off data fixes for `reels`. Run from the dashboard or CLI, e.g.
//   bunx convex run reels/migrations:backfillReels '{"cursor": null}'
// As written that runs on development. For production:
//   bunx convex run --prod reels/migrations:backfillReels '{"cursor": null}'
// Each run handles one batch and schedules the next, so it is safe on any table size and
// harmless to run again (`syncReel` never adds a second row).
import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalMutation } from "../_generated/server";
import { syncReel } from "./list";

const BATCH = 100;

/** Lists every qualifying post that was already up, for deployments that had videos before Reels. */
export const backfillReels = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args): Promise<null> => {
    const batch = await ctx.db
      .query("posts")
      .withIndex("by_visibility_and_status_and_created", (q) => q.eq("visibility", "public").eq("status", "published"))
      .paginate({ numItems: BATCH, cursor: args.cursor });
    for (const post of batch.page) {
      if (post.type === "video") await syncReel(ctx, post._id);
    }
    if (!batch.isDone) {
      await ctx.scheduler.runAfter(0, internal.reels.migrations.backfillReels, { cursor: batch.continueCursor });
    }
    return null;
  },
});
