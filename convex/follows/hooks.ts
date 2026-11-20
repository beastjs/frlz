// What happens after a follow starts. `createFollow` (convex/graph/follows.ts) calls
// this for every new follow: a follow of a public account and an accepted request.
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

/**
 * Runs inside the mutation that created the `followerId` → `followingId` follow.
 * A no-op for now: Task 10 backfills the follower's feed, Task 20 notifies.
 */
export async function onFollowCreated(_ctx: MutationCtx, _followerId: Id<"users">, _followingId: Id<"users">): Promise<void> {}
