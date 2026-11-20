// Follower and following counts, one Sharded Counter key per user and direction.
// Only `createFollow` and `removeFollow` (./follows.ts) change them.
import { ShardedCounter } from "@convex-dev/sharded-counter";
import { components } from "../_generated/api";
import type { Id } from "../_generated/dataModel";

export type FollowCounterKey = `followers:${Id<"users">}` | `following:${Id<"users">}`;

// A few shards per key, so a popular account gaining followers at once doesn't
// serialise on one document; reading a count reads all of its shards.
export const followCounter = new ShardedCounter<FollowCounterKey>(components.shardedCounter, { defaultShards: 4 });

export const followersKey = (userId: Id<"users">): FollowCounterKey => `followers:${userId}`;
export const followingKey = (userId: Id<"users">): FollowCounterKey => `following:${userId}`;
