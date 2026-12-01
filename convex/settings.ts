import { v } from "convex/values";
import { mutation } from "./_generated/server";
import { requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { profileForUser } from "./profiles/view";

/**
 * Changes the caller's account settings. `isPrivate` writes `profiles.isPrivate`, the
 * one place account privacy lives: a private account's posts, lives and follow lists
 * are for its followers (`lib/visibility`).
 */
export const update = mutation({
  args: { isPrivate: v.optional(v.boolean()) },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const profile = await profileForUser(ctx, user._id);
    if (profile === null) return fail("VALIDATION", "Choose a username first.");
    if (args.isPrivate !== undefined && args.isPrivate !== profile.isPrivate) {
      await ctx.db.patch("profiles", profile._id, { isPrivate: args.isPrivate });
    }
    return null;
  },
});
