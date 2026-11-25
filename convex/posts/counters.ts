// How many live posts each author has (the profile's "Posts" count): one Sharded Counter
// key per author. Only posts.create and posts.remove change it; moderation removal
// (Task 25) must decrement it too.
import { ShardedCounter } from "@convex-dev/sharded-counter";
import { components } from "../_generated/api";
import type { Id } from "../_generated/dataModel";

export type PostCounterKey = `posts:${Id<"users">}`;

export const postCounter = new ShardedCounter<PostCounterKey>(components.shardedCounter, { defaultShards: 2 });

export const postsKey = (userId: Id<"users">): PostCounterKey => `posts:${userId}`;
