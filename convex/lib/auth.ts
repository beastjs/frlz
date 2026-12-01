// Who is calling. Every Convex function derives the caller from `ctx.auth` through
// these helpers and never from an argument.
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { fail } from "./errors";

type Role = Doc<"users">["role"];

/**
 * The caller's `users` row, or null when signed out, when `ensureCurrent` has not run
 * yet, or when the account is deleted (a deleted account reads as signed out).
 * Suspended accounts are returned: callers that must refuse them use `requireUser`.
 */
export async function getCurrentUser(ctx: QueryCtx): Promise<Doc<"users"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (identity === null) return null;
  const user = await ctx.db
    .query("users")
    .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
    .unique();
  if (user === null || user.status === "deleted") return null;
  return user;
}

/** A signed-in account, including a suspended account reading its existing data. */
export async function requireSignedIn(ctx: QueryCtx): Promise<Doc<"users">> {
  const user = await getCurrentUser(ctx);
  if (user === null) return fail("UNAUTHENTICATED");
  return user;
}

/** The active caller for writes and staff operations. */
export async function requireUser(ctx: QueryCtx): Promise<Doc<"users">> {
  const user = await requireSignedIn(ctx);
  if (user.status === "suspended") return fail("ACCOUNT_SUSPENDED");
  return user;
}

const ROLE_RANK = { user: 0, moderator: 1, admin: 2 } as const satisfies Record<Role, number>;

/** `requireUser`, then `FORBIDDEN` unless the caller holds `role` or higher (admin satisfies moderator). */
export async function requireRole(ctx: QueryCtx, role: "moderator" | "admin"): Promise<Doc<"users">> {
  const user = await requireUser(ctx);
  if (ROLE_RANK[user.role] < ROLE_RANK[role]) return fail("FORBIDDEN");
  return user;
}
