// The workpool every feed job runs on: fan-out, backfill and cleanup. Bounded
// parallelism keeps a big account's fan-out from crowding out everything else.
import { Workpool } from "@convex-dev/workpool";
import { components, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { PostVisibility } from "../lib/validators";

export const feedPool = new Workpool(components.feedPool, { maxParallelism: 10 });

/**
 * Delivers `postId` to its author's feed and, when its audience allows, to every
 * follower's (feed/fanout.ts#fanOutPost). For any `posts` row: a new post, a repost,
 * a live announcement, a video once it is published. Safe to call again for the same
 * post: rows are never duplicated.
 */
export async function enqueueFanOut(ctx: MutationCtx, postId: Id<"posts">): Promise<void> {
  await feedPool.enqueueMutation(ctx, internal.feed.fanout.fanOutPost, { postId });
}

/** Removes a deleted (or moderator-removed) post from every feed it reached. */
export async function enqueuePostCleanup(ctx: MutationCtx, postId: Id<"posts">): Promise<void> {
  await feedPool.enqueueMutation(ctx, internal.feed.fanout.removePostItems, { postId });
}

/**
 * Whether changing a post's audience from `from` to `to` reaches feeds it didn't
 * before, so it must be fanned out again. Only leaving `private` does: followers
 * already have a `followers` post, and the Following feed is followers only, so
 * `followers` → `public` changes nobody's feed. Narrowing needs no work here: the read
 * time check (`canViewPostWith`) hides the post at once.
 */
export function widensFeedAudience(from: PostVisibility, to: PostVisibility): boolean {
  return from === "private" && to !== "private";
}
