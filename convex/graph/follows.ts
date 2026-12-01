// Writing follow rows. A follow is created only through `createFollow` and deleted only
// through `removeFollow`, so the counters and the follow hooks stay in one place.
import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { onFollowCreated, onFollowRemoved } from "../follows/hooks";
import { followCounter, followersKey, followingKey } from "./counters";

async function followRow(ctx: QueryCtx, followerId: Id<"users">, followingId: Id<"users">) {
  return await ctx.db
    .query("follows")
    .withIndex("by_pair", (q) => q.eq("followerId", followerId).eq("followingId", followingId))
    .unique();
}

/**
 * Starts the `followerId` → `followingId` follow: inserts the row, counts it and runs
 * `onFollowCreated`. Returns false (and does nothing) when it already exists. Callers
 * check blocks and privacy first.
 */
export async function createFollow(ctx: MutationCtx, followerId: Id<"users">, followingId: Id<"users">): Promise<boolean> {
  if ((await followRow(ctx, followerId, followingId)) !== null) return false;
  await ctx.db.insert("follows", { followerId, followingId, createdAt: Date.now() });
  await followCounter.inc(ctx, followersKey(followingId));
  await followCounter.inc(ctx, followingKey(followerId));
  await onFollowCreated(ctx, followerId, followingId);
  return true;
}

/**
 * Deletes the `followerId` → `followingId` follow, uncounts it and runs `onFollowRemoved`.
 * Returns whether one existed.
 */
export async function removeFollow(ctx: MutationCtx, followerId: Id<"users">, followingId: Id<"users">): Promise<boolean> {
  const row = await followRow(ctx, followerId, followingId);
  if (row === null) return false;
  await ctx.db.delete("follows", row._id);
  await followCounter.dec(ctx, followersKey(followingId));
  await followCounter.dec(ctx, followingKey(followerId));
  await onFollowRemoved(ctx, followerId, followingId);
  return true;
}

/** The pending `fromId` → `toId` follow request, if any. */
export async function followRequestRow(ctx: QueryCtx, fromId: Id<"users">, toId: Id<"users">) {
  return await ctx.db
    .query("follow_requests")
    .withIndex("by_pair", (q) => q.eq("fromId", fromId).eq("toId", toId))
    .unique();
}

/** Deletes the pending `fromId` → `toId` follow request. Returns whether one existed. */
export async function removeFollowRequest(ctx: MutationCtx, fromId: Id<"users">, toId: Id<"users">): Promise<boolean> {
  const row = await followRequestRow(ctx, fromId, toId);
  if (row === null) return false;
  await ctx.db.delete("follow_requests", row._id);
  return true;
}
