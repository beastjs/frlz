// Post reaction counts, on Sharded Counters: one total per post and one per reaction
// type. Only convex/reactions.ts changes them, the total and the type in the same
// mutation, so the total is always the sum of the types. Feeds read the total alone
// (`reactionTotal`, in every PostView); the per-type split is only in reactions.summary.
import { ShardedCounter } from "@convex-dev/sharded-counter";
import { components } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { ReactionType } from "../lib/validators";

export const REACTION_TYPES = ["like", "love", "laugh", "fire", "clap", "wow"] as const satisfies readonly ReactionType[];

export type ReactionCounterKey = `post:${Id<"posts">}:reactions` | `post:${Id<"posts">}:reaction:${ReactionType}`;

// A few shards per key: a popular post collecting reactions at once doesn't serialise
// on one document. Reading a count reads all of its shards.
export const reactionCounter = new ShardedCounter<ReactionCounterKey>(components.shardedCounter, { defaultShards: 4 });

export const reactionTotalKey = (postId: Id<"posts">): ReactionCounterKey => `post:${postId}:reactions`;
export const reactionTypeKey = (postId: Id<"posts">, type: ReactionType): ReactionCounterKey => `post:${postId}:reaction:${type}`;

/** How many reactions `postId` has, of every type. */
export async function reactionTotal(ctx: QueryCtx, postId: Id<"posts">): Promise<number> {
  return Math.max(0, await reactionCounter.count(ctx, reactionTotalKey(postId)));
}

/** How many reactions of each type `postId` has. */
export async function reactionCountsByType(ctx: QueryCtx, postId: Id<"posts">): Promise<Record<ReactionType, number>> {
  const counts = await Promise.all(REACTION_TYPES.map((type) => reactionCounter.count(ctx, reactionTypeKey(postId, type))));
  const byType = {} as Record<ReactionType, number>;
  REACTION_TYPES.forEach((type, index) => {
    byType[type] = Math.max(0, counts[index]!);
  });
  return byType;
}
