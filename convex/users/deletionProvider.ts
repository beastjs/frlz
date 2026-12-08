"use node";

import Mux from "@mux/ts";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { v } from "convex/values";
import { components, internal } from "../_generated/api";
import { env, internalAction } from "../_generated/server";
import { createMuxClient } from "../live/providers/mux/client";
import { deleteImageObject } from "../media/r2";
import { closeStripeSubscription, closeTestMembership } from "../memberships/stripeCleanup";
import { premiumMode } from "../premium/config";
import { premiumStripe } from "../premium/stripeClient";
import { deletionArgs, type DeletionResource } from "./deletionTargets";

async function unlessMuxMissing<T>(request: () => Promise<T>): Promise<T | undefined> {
  try {
    return await request();
  } catch (error) {
    if (!(error instanceof Mux.NotFoundError)) throw error;
  }
}

function firebaseAuth() {
  const name = "super-crush-account-deletion";
  const existing = getApps().find((app) => app.name === name);
  if (existing !== undefined) return getAuth(existing);
  const raw = env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT is required for account deletion.");
  let account: unknown;
  try {
    account = JSON.parse(raw);
  } catch {
    throw new Error("FIREBASE_SERVICE_ACCOUNT must be valid JSON.");
  }
  if (typeof account !== "object" || account === null) throw new Error("Invalid Firebase service account.");
  const fields = account as Record<string, unknown>;
  const projectId = fields.project_id ?? fields.projectId;
  const clientEmail = fields.client_email ?? fields.clientEmail;
  const privateKey = fields.private_key ?? fields.privateKey;
  if (typeof projectId !== "string" || typeof clientEmail !== "string" || typeof privateKey !== "string") {
    throw new Error("The Firebase service account is missing required properties.");
  }
  if (projectId !== process.env.FIREBASE_PROJECT_ID) throw new Error("The Firebase service account is for a different project.");
  return getAuth(initializeApp({ credential: cert({ projectId, clientEmail, privateKey }) }, name));
}

export const deletionServices = {
  async firebase(uid: string): Promise<void> {
    try {
      await firebaseAuth().deleteUser(uid);
    } catch (error) {
      const missing = typeof error === "object" && error !== null && "code" in error && error.code === "auth/user-not-found";
      if (!missing) throw error;
    }
  },
  image: deleteImageObject,
  membership: closeTestMembership,
  async premium(live: boolean, sessionId?: string, subscriptionId?: string): Promise<void> {
    if (premiumMode() !== live) throw new Error("The Stripe mode for this Premium subscription is unavailable.");
    await closeStripeSubscription(premiumStripe(), sessionId, subscriptionId);
  },
  async stream(streamId: string): Promise<void> {
    const mux = createMuxClient();
    const initial = await unlessMuxMissing(() => mux.video.liveStreams.retrieve(streamId));
    if (initial === undefined) return;
    await unlessMuxMissing(() => mux.video.liveStreams.disable(streamId));
    const stopped = await unlessMuxMissing(() => mux.video.liveStreams.retrieve(streamId));
    const recordings = new Set([
      initial.active_asset_id, stopped?.active_asset_id, ...(initial.recent_asset_ids ?? []), ...(stopped?.recent_asset_ids ?? []),
    ]);
    for (const id of recordings) {
      if (id !== undefined) await unlessMuxMissing(() => mux.video.assets.delete(id));
    }
    await unlessMuxMissing(() => mux.video.liveStreams.delete(streamId));
  },
  async video(assetId?: string, uploadId?: string): Promise<void> {
    const mux = createMuxClient();
    const ids = new Set<string>();
    if (assetId !== undefined) ids.add(assetId);
    if (uploadId !== undefined) {
      const upload = await unlessMuxMissing(() => mux.video.uploads.retrieve(uploadId));
      if (upload?.status === "waiting") await unlessMuxMissing(() => mux.video.uploads.cancel(uploadId));
      if (upload?.asset_id !== undefined) ids.add(upload.asset_id);
    }
    for (const id of ids) await unlessMuxMissing(() => mux.video.assets.delete(id));
  },
};

export const remove = internalAction({
  args: deletionArgs,
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const resource: DeletionResource | null = await ctx.runQuery(internal.users.deletion.resource, args);
    if (resource === null) {
      if (args.target.kind === "membership" || args.target.kind === "premium") {
        await ctx.runMutation(internal.users.deletion.resourceRemoved, args);
      }
      return null;
    }
    switch (resource.kind) {
      case "stream":
        await deletionServices.stream(resource.streamId);
        await ctx.runMutation(components.mux.sync.markLiveStreamDeletedPublic, { muxLiveStreamId: resource.streamId });
        break;
      case "replay":
        await deletionServices.video(resource.assetId);
        await ctx.runMutation(components.mux.sync.markAssetDeletedPublic, { muxAssetId: resource.assetId });
        break;
      case "media":
        if (resource.r2Key !== undefined) await deletionServices.image(resource.r2Key);
        if (resource.assetId !== undefined || resource.uploadId !== undefined) {
          await deletionServices.video(resource.assetId, resource.uploadId);
          if (resource.assetId !== undefined) {
            await ctx.runMutation(components.mux.sync.markAssetDeletedPublic, { muxAssetId: resource.assetId });
          }
          if (resource.uploadId !== undefined) {
            await ctx.runMutation(components.mux.sync.markUploadDeletedPublic, { muxUploadId: resource.uploadId });
          }
        }
        break;
      case "membership":
        await deletionServices.membership(resource.sessionId, resource.subscriptionId);
        break;
      case "premium":
        await deletionServices.premium(resource.live, resource.sessionId, resource.subscriptionId);
        break;
      case "firebase":
        await deletionServices.firebase(resource.uid);
        break;
    }
    await ctx.runMutation(internal.users.deletion.resourceRemoved, args);
    return null;
  },
});
