// What else happens when a broadcast starts. Called from the webhook processor
// (live/webhooks.ts) exactly once per session, inside the mutation that first moves it to
// `live`, after the announcement post is written.
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

/**
 * A no-op until Task 20, which notifies followers here (through Workpool batches, never
 * from the webhook HTTP action).
 */
export async function onLiveStarted(_ctx: MutationCtx, _sessionId: Id<"live_stream_sessions">): Promise<void> {}

/** The processor calls the hooks through this object, so tests can watch them. */
export const liveHooks = { onLiveStarted };
