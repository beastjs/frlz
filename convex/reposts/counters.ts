// How many times a post was reposted (`post:<id>:reposts`, PostView.counts.reposts), on
// a Sharded Counter. Only reposts/write.ts changes it, with the repost row.
import { ShardedCounter } from "@convex-dev/sharded-counter";
import { components } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

export type RepostCounterKey = `post:${Id<"posts">}:reposts`;

export const repostCounter = new ShardedCounter<RepostCounterKey>(components.shardedCounter, { defaultShards: 4 });

export const repostsKey = (postId: Id<"posts">): RepostCounterKey => `post:${postId}:reposts`;

export async function repostCount(ctx: QueryCtx, postId: Id<"posts">): Promise<number> {
  return Math.max(0, await repostCounter.count(ctx, repostsKey(postId)));
}
