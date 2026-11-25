// Post and hashtag counts, on Sharded Counters (a hot count never serialises writes on
// one document).
//
// Posts: one key per author per visibility, so `posts.count` can add up only what the
// viewer may see (a count must not reveal hidden posts). posts.create, posts.update (a
// visibility change moves the post) and posts.remove change them; moderation removal
// (Task 25) must decrement too. Only published posts count: a video (Task 16) is counted
// when it becomes published, not while processing.
//
// Hashtags: one key per tag, the number of live posts using it. The `hashtags` table
// keeps the tag's identity; only posts/write.ts#syncHashtags changes the count.
import { ShardedCounter } from "@convex-dev/sharded-counter";
import { components } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { PostVisibility } from "../lib/validators";

export type PostCounterKey = `posts:${Id<"users">}:${PostVisibility}`;

export const postCounter = new ShardedCounter<PostCounterKey>(components.shardedCounter, { defaultShards: 2 });

export const postsKey = (userId: Id<"users">, visibility: PostVisibility): PostCounterKey => `posts:${userId}:${visibility}`;

export type HashtagCounterKey = `tag:${string}`;

// More shards than per-author keys: a trending tag gains posts from many authors at once.
export const hashtagCounter = new ShardedCounter<HashtagCounterKey>(components.shardedCounter, { defaultShards: 8 });

export const hashtagKey = (tag: string): HashtagCounterKey => `tag:${tag}`;

/** How many live posts use `tag` (lowercased, as extractHashtags gives it). */
export async function hashtagCount(ctx: QueryCtx, tag: string): Promise<number> {
  return Math.max(0, await hashtagCounter.count(ctx, hashtagKey(tag)));
}
