// One-off data fixes for `profiles`. Run from the dashboard or CLI, e.g.
//   bunx convex run profiles/migrations:backfillActive '{"cursor": null}'
// Each run handles one batch and schedules the next, so it is safe on any table size and
// harmless to run again.
import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalMutation } from "../_generated/server";

const BATCH = 100;

/** Sets `profiles.active` from the owner's `users.status` on every profile (Task 8). */
export const backfillActive = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args): Promise<null> => {
    const batch = await ctx.db.query("profiles").paginate({ numItems: BATCH, cursor: args.cursor });
    for (const profile of batch.page) {
      const owner = await ctx.db.get("users", profile.userId);
      const active = owner !== null && owner.status === "active";
      if (profile.active !== active) await ctx.db.patch("profiles", profile._id, { active });
    }
    if (!batch.isDone) {
      await ctx.scheduler.runAfter(0, internal.profiles.migrations.backfillActive, { cursor: batch.continueCursor });
    }
    return null;
  },
});
