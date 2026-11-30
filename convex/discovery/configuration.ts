import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { type PostVisibility, vVisibility } from "../lib/validators";

export const liveDefaultFields = {
  categoryId: v.union(v.id("categories"), v.null()),
  visibility: vVisibility,
};

export function liveDefaultsRow(ctx: QueryCtx) {
  return ctx.db.query("live_defaults").withIndex("by_key", (q) => q.eq("key", "live")).unique();
}

export async function activeCategory(ctx: QueryCtx, id: Id<"categories">) {
  const row = await ctx.db.get("categories", id);
  return row?.archived ? null : row;
}

export async function readLiveDefaults(ctx: QueryCtx): Promise<{ categoryId: Id<"categories"> | null; visibility: PostVisibility }> {
  const row = await liveDefaultsRow(ctx);
  const category = row?.categoryId ? await activeCategory(ctx, row.categoryId) : null;
  return { categoryId: category?._id ?? null, visibility: row?.visibility ?? "public" };
}
