// What else happens when a broadcast starts. Called from the webhook processor
// (live/webhooks.ts) exactly once per session, inside the mutation that first moves it to
// `live`, after the announcement post is written.
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { announcesLive } from "../notifications/fanout";
import { notifyPool } from "../notifications/pool";

/**
 * Queues the followers' `live_started` notifications (notifications/fanout.ts) on
 * notifyPool, for a `public` or `followers` broadcast. Nothing is sent from here: the
 * fan-out runs in its own jobs, in batches, never in the webhook HTTP action.
 */
export async function onLiveStarted(ctx: MutationCtx, sessionId: Id<"live_stream_sessions">): Promise<void> {
  const session = await ctx.db.get("live_stream_sessions", sessionId);
  if (session === null || !announcesLive(session)) return;
  await notifyPool.enqueueMutation(ctx, internal.notifications.fanout.liveStarted, { sessionId });
}

/** The processor calls the hooks through this object, so tests can watch them. */
export const liveHooks = { onLiveStarted };
