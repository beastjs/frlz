import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { activeCategory, liveDefaultFields, liveDefaultsRow, readLiveDefaults } from "./discovery/configuration";
import { requireRole } from "./lib/auth";
import { fail } from "./lib/errors";

export const liveDefaults = query({
  args: {},
  returns: v.object(liveDefaultFields),
  handler: readLiveDefaults,
});

export const setLiveDefaults = mutation({
  args: liveDefaultFields,
  returns: v.null(),
  handler: async (ctx, { categoryId, visibility }) => {
    await requireRole(ctx, "admin");
    if (categoryId !== null && await activeCategory(ctx, categoryId) === null) {
      return fail("VALIDATION", "Choose an active category.");
    }
    const row = await liveDefaultsRow(ctx);
    if (row) await ctx.db.patch("live_defaults", row._id, { categoryId: categoryId ?? undefined, visibility });
    else await ctx.db.insert("live_defaults", { key: "live", ...(categoryId ? { categoryId } : {}), visibility });
    return null;
  },
});
