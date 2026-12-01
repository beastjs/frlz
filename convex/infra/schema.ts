import { defineTable } from "convex/server";
import { v } from "convex/values";

export const vWebhookProvider = v.literal("mux");

export const infraTables = {
  // Every verified provider webhook, once (deduped by `eventId`): the log of what the
  // provider told us. `payload` is the event as JSON after `stripSecrets`, so no stream
  // key or other secret is ever stored. live/webhooks.ts#process applies it and sets
  // `processedAt` (with `outcome`) only when that succeeds.
  webhook_events: defineTable({
    provider: vWebhookProvider,
    /** The provider's event ID (Mux `id`). */
    eventId: v.string(),
    /** e.g. `video.live_stream.active`. */
    type: v.string(),
    /** The object the event is about (Mux `data.id`): a live stream or an asset. */
    objectId: v.optional(v.string()),
    /** When the provider created the event (Mux `created_at`, ms). */
    occurredAt: v.number(),
    receivedAt: v.number(),
    processedAt: v.optional(v.number()),
    /** What processing did, e.g. `applied`, `stale`, `unknown_stream` (for debugging). */
    outcome: v.optional(v.string()),
    /** The whole event, secrets stripped, as JSON. */
    payload: v.string(),
  }).index("by_provider_event", ["provider", "eventId"]),
};
