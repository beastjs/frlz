// Deleting graph rows. Follow rows are deleted only through `removeFollow`, so anything
// that must happen when a follow ends (Task 7: follower counts) happens in one place.
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

/** Deletes the `followerId` → `followingId` follow. Returns whether one existed. */
export async function removeFollow(ctx: MutationCtx, followerId: Id<"users">, followingId: Id<"users">): Promise<boolean> {
  const row = await ctx.db
    .query("follows")
    .withIndex("by_pair", (q) => q.eq("followerId", followerId).eq("followingId", followingId))
    .unique();
  if (row === null) return false;
  await ctx.db.delete("follows", row._id);
  return true;
}

/** Deletes the pending `fromId` → `toId` follow request. Returns whether one existed. */
export async function removeFollowRequest(ctx: MutationCtx, fromId: Id<"users">, toId: Id<"users">): Promise<boolean> {
  const row = await ctx.db
    .query("follow_requests")
    .withIndex("by_pair", (q) => q.eq("fromId", fromId).eq("toId", toId))
    .unique();
  if (row === null) return false;
  await ctx.db.delete("follow_requests", row._id);
  return true;
}
