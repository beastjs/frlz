// What happens when a follow starts or ends. `createFollow` and `removeFollow`
// (convex/graph/follows.ts) are the only places follows are written, and they call
// these: a follow of a public account, an accepted request, an unfollow, a block
// (both ways), an account going away.
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { feedPool } from "../feed/pool";
import { endSharesBetween } from "../posts/shares";

/**
 * Runs inside the mutation that created the `followerId` → `followingId` follow: the
 * follower's feed gets the account's newest posts (feed/fanout.ts#backfill). Task 20
 * adds the notification.
 */
export async function onFollowCreated(ctx: MutationCtx, followerId: Id<"users">, followingId: Id<"users">): Promise<void> {
  await feedPool.enqueueMutation(ctx, internal.feed.fanout.backfill, { followerId, authorId: followingId });
}

/**
 * Runs inside the mutation that ended the `followerId` → `followingId` follow: that
 * account's posts leave the follower's feed (feed/fanout.ts#removeAuthorItems). The
 * feed hides them at once anyway; this clears the rows. "Only you" posts either shared
 * with the other stop being shared, for good.
 */
export async function onFollowRemoved(ctx: MutationCtx, followerId: Id<"users">, followingId: Id<"users">): Promise<void> {
  await feedPool.enqueueMutation(ctx, internal.feed.fanout.removeAuthorItems, { userId: followerId, authorId: followingId });
  await endSharesBetween(ctx, followerId, followingId);
}
