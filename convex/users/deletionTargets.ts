import { type Infer, v } from "convex/values";

export const vDeletionTarget = v.union(
  v.object({ kind: v.literal("stream"), id: v.id("live_streams") }),
  v.object({ kind: v.literal("replay"), id: v.id("live_stream_sessions") }),
  v.object({ kind: v.literal("media"), id: v.id("media_assets") }),
  v.object({ kind: v.literal("membership"), id: v.id("memberships") }),
  v.object({ kind: v.literal("premium"), id: v.id("premium_accounts") }),
  v.object({ kind: v.literal("firebase") }),
);
export type DeletionTarget = Infer<typeof vDeletionTarget>;

export const deletionArgs = { userId: v.id("users"), target: vDeletionTarget };

export const vDeletionResource = v.union(
  v.object({ kind: v.literal("stream"), streamId: v.string() }),
  v.object({ kind: v.literal("replay"), assetId: v.string() }),
  v.object({ kind: v.literal("media"), r2Key: v.optional(v.string()), assetId: v.optional(v.string()), uploadId: v.optional(v.string()) }),
  v.object({ kind: v.literal("membership"), sessionId: v.optional(v.string()), subscriptionId: v.optional(v.string()) }),
  v.object({ kind: v.literal("premium"), live: v.boolean(), sessionId: v.optional(v.string()), subscriptionId: v.optional(v.string()) }),
  v.object({ kind: v.literal("firebase"), uid: v.string() }),
);
export type DeletionResource = Infer<typeof vDeletionResource>;
