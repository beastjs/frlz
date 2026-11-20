import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { getCurrentUser } from "./lib/auth";
import { fail } from "./lib/errors";

/** `profile` stays null until profiles exist (Task 4 widens it). */
export type MeResult = { user: Doc<"users">; profile: null } | null;

/** The signed-in caller's account, or null when signed out or not yet created. */
export const me = query({
  args: {},
  handler: async (ctx): Promise<MeResult> => {
    const user = await getCurrentUser(ctx);
    if (user === null) return null;
    return { user, profile: null };
  },
});

/**
 * Creates the caller's `users` row on first sign-in; afterwards returns the existing one.
 * Idempotent: two tabs signing in at once conflict on the `by_token` read and Convex
 * retries one, which then finds the other's row. A deleted account is never recreated
 * or reactivated.
 */
export const ensureCurrent = mutation({
  args: {},
  handler: async (ctx): Promise<Id<"users">> => {
    const identity = await ctx.auth.getUserIdentity();
    if (identity === null) return fail("UNAUTHENTICATED");
    const existing = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
      .unique();
    if (existing !== null) {
      if (existing.status === "deleted") return fail("UNAUTHENTICATED");
      if (identity.email !== undefined && identity.email !== existing.email) {
        await ctx.db.patch("users", existing._id, { email: identity.email });
      }
      return existing._id;
    }
    return await ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      firebaseUid: identity.subject,
      ...(identity.email === undefined ? {} : { email: identity.email }),
      role: "user",
      status: "active",
      verified: false,
      createdAt: Date.now(),
    });
  },
});
