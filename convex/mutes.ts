import { paginationOptsValidator, type PaginationResult } from "convex/server";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { profileCard, requireOtherUser } from "./graph/people";
import { getCurrentUser, requireSignedIn, requireUser } from "./lib/auth";
import type { ProfileView } from "./profiles/types";

async function muteRow(ctx: QueryCtx, muterId: Id<"users">, mutedId: Id<"users">) {
  return await ctx.db
    .query("muted_users")
    .withIndex("by_pair", (q) => q.eq("muterId", muterId).eq("mutedId", mutedId))
    .unique();
}

/**
 * Mutes `userId`: their posts and activity stay out of your feeds and notifications.
 * They aren't told, follows stay, and their profile stays visible. Muting yourself is
 * `VALIDATION`; muting twice is harmless.
 */
export const mute = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const target = await requireOtherUser(ctx, user, args.userId);
    if ((await muteRow(ctx, user._id, target._id)) === null) {
      await ctx.db.insert("muted_users", { muterId: user._id, mutedId: target._id });
    }
    return null;
  },
});

/** Unmutes `userId`, if you had muted them. */
export const unmute = mutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const row = await muteRow(ctx, user._id, args.userId);
    if (row !== null) await ctx.db.delete("muted_users", row._id);
    return null;
  },
});

/** Whether you have muted `userId` (false when signed out), for the profile menu. */
export const isMuted = query({
  args: { userId: v.id("users") },
  handler: async (ctx, args): Promise<boolean> => {
    const user = await getCurrentUser(ctx);
    if (user === null) return false;
    return (await muteRow(ctx, user._id, args.userId)) !== null;
  },
});

/** The accounts you have muted, newest first, as profile cards. */
export const list = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, args): Promise<PaginationResult<ProfileView>> => {
    const user = await requireSignedIn(ctx);
    const result = await ctx.db
      .query("muted_users")
      .withIndex("by_muter", (q) => q.eq("muterId", user._id))
      .order("desc")
      .paginate(args.paginationOpts);
    const cards = await Promise.all(result.page.map((row) => profileCard(ctx, row.mutedId, user._id)));
    return { ...result, page: cards.filter((card) => card !== null) };
  },
});
