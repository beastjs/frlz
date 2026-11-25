// Shared by the follow, block and mute functions: checking who an action targets, and
// turning listed user ids into profile cards.
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { fail } from "../lib/errors";
import type { ProfileView } from "../profiles/types";
import { profileForUser, toProfileView } from "../profiles/view";

/**
 * The account `userId` names, for an action the caller takes on someone else.
 * `VALIDATION` when it is the caller, `NOT_FOUND` when it is missing or deleted.
 */
export async function requireOtherUser(ctx: QueryCtx, caller: Doc<"users">, userId: Id<"users">): Promise<Doc<"users">> {
  if (userId === caller._id) return fail("VALIDATION", "You can't do that to your own account.");
  const target = await ctx.db.get("users", userId);
  if (target === null || target.status === "deleted") return fail("NOT_FOUND");
  return target;
}

/** Whether `userId` shows up in lists at all: not deleted, and has a username. */
export async function isListable(ctx: QueryCtx, userId: Id<"users">): Promise<boolean> {
  const [owner, profile] = await Promise.all([ctx.db.get("users", userId), profileForUser(ctx, userId)]);
  return owner !== null && owner.status !== "deleted" && profile !== null;
}

/**
 * `userId`'s profile card as `viewerId` (null when signed out) sees it, or null when the
 * account is deleted or has no username yet (lists skip those, so a page can come back
 * shorter than asked).
 */
export async function profileCard(ctx: QueryCtx, userId: Id<"users">, viewerId: Id<"users"> | null): Promise<ProfileView | null> {
  const [owner, profile] = await Promise.all([ctx.db.get("users", userId), profileForUser(ctx, userId)]);
  if (owner === null || owner.status === "deleted" || profile === null) return null;
  return await toProfileView(ctx, profile, owner, viewerId);
}
