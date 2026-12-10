import { vOnCompleteArgs, Workpool } from "@convex-dev/workpool";
import { v } from "convex/values";
import { components, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx } from "../_generated/server";
import { deletePreviewImage } from "../lib/linkPreviews";
import { resetUserRateLimits } from "../lib/rateLimits";
import { viewerPresence } from "../live/presence";
import { IMAGE_UPLOAD_TTL_MS } from "../media/r2";
import { CHECKOUT_LIFETIME_SECONDS } from "../memberships/rules";
import { premiumAccount } from "../premium";
import { profileForUser } from "../profiles/view";
import { liveReactionCounter, liveReactionKey } from "../reactions/liveCounters";
import { LIVE_REACTION_TYPES } from "../reactions/liveRules";
import { clearAccountCounters, DELETION_BATCH, drainRows, purgeAccountRows, purgeComment, purgePost } from "./deletionRows";
import { deletionArgs, type DeletionResource, type DeletionTarget, vDeletionResource } from "./deletionTargets";
import { identityFingerprint } from "./identity";

const providerPool = new Workpool(components.deletionPool, {
  maxParallelism: 4,
  retryActionsByDefault: true,
  defaultRetryBehavior: { maxAttempts: 8, initialBackoffMs: 5_000, base: 3 },
});

async function next(ctx: MutationCtx, userId: Id<"users">, delay = 0): Promise<null> {
  await ctx.scheduler.runAfter(delay, internal.users.deletion.purge, { userId });
  return null;
}

async function deleteResource(ctx: MutationCtx, userId: Id<"users">, target: DeletionTarget): Promise<null> {
  await providerPool.enqueueAction(ctx, internal.users.deletionProvider.remove, { userId, target }, {
    onComplete: internal.users.deletion.providerComplete,
    context: userId,
  });
  return null;
}

/** Back off if a provider stays unavailable beyond the pool's ordinary retry window. */
export const providerComplete = internalMutation({
  args: vOnCompleteArgs(v.id("users"), v.null()),
  returns: v.null(),
  handler: async (ctx, { context: userId, result }): Promise<null> => {
    if (result.kind !== "failed") return null;
    return next(ctx, userId, 60 * 60_000);
  },
});

async function purgeSession(ctx: MutationCtx, session: Doc<"live_stream_sessions">): Promise<null> {
  const { _id: id, creatorId } = session;
  if (
    await drainRows(ctx, "live_stream_chat_messages", ctx.db.query("live_stream_chat_messages").withIndex("by_session_and_created", (q) => q.eq("sessionId", id)),
      (row) => deletePreviewImage(ctx, row.linkPreview))
    || await drainRows(ctx, "live_reaction_events", ctx.db.query("live_reaction_events").withIndex("by_session_and_created", (q) => q.eq("sessionId", id)))
    || await drainRows(ctx, "notifications", ctx.db.query("notifications").withIndex("by_session", (q) => q.eq("sessionId", id)))
    || !await viewerPresence.clear(ctx, id, DELETION_BATCH)
  ) return next(ctx, creatorId);
  for (const reaction of LIVE_REACTION_TYPES) await liveReactionCounter.reset(ctx, liveReactionKey(id, reaction));
  if (session.muxAssetId !== undefined) return deleteResource(ctx, creatorId, { kind: "replay", id });
  await ctx.db.delete("live_stream_sessions", id);
  return next(ctx, creatorId);
}

/** Each transaction advances one bounded part of the purge. External work keeps its source row until it succeeds. */
export const purge = internalMutation({
  args: { userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, { userId }): Promise<null> => {
    const user = await ctx.db.get("users", userId);
    if (user?.status !== "deleted") return null;

    const offer = await ctx.db.query("membership_offers").withIndex("by_creator", (q) => q.eq("creatorId", userId)).unique();
    if (offer !== null) await ctx.db.delete("membership_offers", offer._id);

    // Stop ingest first so the creator's channel cannot produce more recordings.
    const stream = await ctx.db.query("live_streams").withIndex("by_creator", (q) => q.eq("creatorId", userId)).first();
    if (stream !== null) return deleteResource(ctx, userId, { kind: "stream", id: stream._id });
    const session = await ctx.db.query("live_stream_sessions").withIndex("by_creator_and_status", (q) => q.eq("creatorId", userId)).first();
    if (session !== null) return purgeSession(ctx, session);

    const premium = await premiumAccount(ctx, userId);
    if (premium) {
      if (premium.stripeSessionId || premium.stripeSubscriptionId) {
        return deleteResource(ctx, userId, { kind: "premium", id: premium._id });
      }
      const remaining = premium.expiresAt - Date.now();
      if (remaining > 0) return next(ctx, userId, remaining);
      await ctx.db.delete("premium_accounts", premium._id);
    }

    const membership = await ctx.db.query("memberships").withIndex("by_fan_and_creator", (q) => q.eq("fanId", userId)).first()
      ?? await ctx.db.query("memberships").withIndex("by_creator", (q) => q.eq("creatorId", userId)).first();
    if (membership !== null) {
      if (membership.stripeSessionId !== undefined || membership.stripeSubscriptionId !== undefined) {
        return deleteResource(ctx, userId, { kind: "membership", id: membership._id });
      }
      // An in-flight Stripe request can still return IDs before the pending checkout expires.
      const remaining = membership.startedAt + CHECKOUT_LIFETIME_SECONDS * 1000 - Date.now();
      if (!membership.expired && remaining > 0) return next(ctx, userId, remaining);
      await ctx.db.delete("memberships", membership._id);
      return next(ctx, userId);
    }

    const post = await ctx.db.query("posts").withIndex("by_author_and_created", (q) => q.eq("authorId", userId)).first();
    if (post !== null) {
      await purgePost(ctx, post);
      return next(ctx, userId);
    }
    const comment = await ctx.db.query("comments").withIndex("by_author_and_created", (q) => q.eq("authorId", userId)).first();
    if (comment !== null) {
      await purgeComment(ctx, comment, true);
      return next(ctx, userId);
    }
    if (await purgeAccountRows(ctx, userId) || !await viewerPresence.clearUser(ctx, userId, DELETION_BATCH)) {
      return next(ctx, userId);
    }
    const profile = await profileForUser(ctx, userId);
    if (profile !== null) await ctx.db.delete("profiles", profile._id);

    const asset = await ctx.db.query("media_assets").withIndex("by_owner", (q) => q.eq("ownerId", userId)).first();
    if (asset !== null) {
      if (asset.r2Key !== undefined) {
        // A signed PUT can still write the object until it expires, even after sign-out.
        const wait = asset.createdAt + IMAGE_UPLOAD_TTL_MS - Date.now();
        if (wait > 0) return next(ctx, userId, wait);
      }
      return deleteResource(ctx, userId, { kind: "media", id: asset._id });
    }

    await clearAccountCounters(ctx, userId);
    await resetUserRateLimits(ctx, userId);
    return deleteResource(ctx, userId, { kind: "firebase" });
  },
});

export const resource = internalQuery({
  args: deletionArgs,
  returns: v.union(vDeletionResource, v.null()),
  handler: async (ctx, { userId, target }): Promise<DeletionResource | null> => {
    const user = await ctx.db.get("users", userId);
    if (user?.status !== "deleted") return null;
    switch (target.kind) {
      case "stream": {
        const row = await ctx.db.get("live_streams", target.id);
        return row?.creatorId === userId ? { kind: "stream", streamId: row.muxLiveStreamId } : null;
      }
      case "replay": {
        const row = await ctx.db.get("live_stream_sessions", target.id);
        return row?.creatorId === userId && row.muxAssetId !== undefined ? { kind: "replay", assetId: row.muxAssetId } : null;
      }
      case "media": {
        const row = await ctx.db.get("media_assets", target.id);
        return row?.ownerId === userId ? {
          kind: "media", r2Key: row.r2Key, assetId: row.muxAssetId, uploadId: row.muxUploadId,
        } : null;
      }
      case "membership": {
        const row = await ctx.db.get("memberships", target.id);
        return row && (row.creatorId === userId || row.fanId === userId) ? {
          kind: "membership", sessionId: row.stripeSessionId, subscriptionId: row.stripeSubscriptionId,
        } : null;
      }
      case "premium": {
        const row = await ctx.db.get("premium_accounts", target.id);
        return row?.userId === userId ? {
          kind: "premium", live: row.live, sessionId: row.stripeSessionId, subscriptionId: row.stripeSubscriptionId,
        } : null;
      }
      case "firebase":
        return { kind: "firebase", uid: user.firebaseUid };
    }
  },
});

/** Advance only after a provider confirms deletion (or that its resource was already absent). */
export const resourceRemoved = internalMutation({
  args: deletionArgs,
  returns: v.null(),
  handler: async (ctx, { userId, target }): Promise<null> => {
    const user = await ctx.db.get("users", userId);
    if (user?.status !== "deleted") return null;
    switch (target.kind) {
      case "stream":
        if ((await ctx.db.get("live_streams", target.id))?.creatorId !== userId) return null;
        await ctx.db.delete("live_streams", target.id);
        break;
      case "replay":
        if ((await ctx.db.get("live_stream_sessions", target.id))?.creatorId !== userId) return null;
        await ctx.db.delete("live_stream_sessions", target.id);
        break;
      case "media":
        if ((await ctx.db.get("media_assets", target.id))?.ownerId !== userId) return null;
        await ctx.db.delete("media_assets", target.id);
        break;
      case "membership": {
        const row = await ctx.db.get("memberships", target.id);
        if (!row) break; // The other party's deletion may already have removed the row.
        if (row.creatorId !== userId && row.fanId !== userId) return null;
        await ctx.db.delete("memberships", target.id);
        break;
      }
      case "premium": {
        const row = await ctx.db.get("premium_accounts", target.id);
        if (!row) break;
        if (row.userId !== userId) return null;
        await ctx.db.delete("premium_accounts", target.id);
        break;
      }
      case "firebase":
        await ctx.db.insert("deleted_identities", { fingerprint: await identityFingerprint(user.tokenIdentifier) });
        await ctx.db.delete("users", userId);
        return null;
    }
    return next(ctx, userId);
  },
});
