"use node";
// Every Mux API call runs here, in the Node runtime (S17: playback tokens are signed with
// `@mux/ts`'s jwt helpers here). These internal actions are called only by the actions in
// convex/live.ts after they have checked who is asking. Nothing here stores, schedules or
// logs a stream key: only getStreamKey / resetStreamKey return one, to their caller.
import Mux from "@mux/ts";
import { v } from "convex/values";
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import { internalAction } from "../../../_generated/server";
import { fail } from "../../../lib/errors";
import { type VideoDownload, vVideoDownload } from "../../types";
import type { StreamingProvider, StreamResult } from "../types";
import { requireMuxApi, requireMuxSigning } from "./config";
import { createMuxProvider } from "./service";

const env = (name: string): string | undefined => {
  const value = (process.env[name] ?? "").trim();
  return value === "" ? undefined : value;
};

/**
 * The provider for this deployment's Mux credentials. `VALIDATION` "Streaming isn't set
 * up yet" when MUX_TOKEN_ID / MUX_TOKEN_SECRET are missing. The SDK's own logging is off,
 * so no request or response body reaches the function logs.
 */
export function createMuxClient(): Mux {
  requireMuxApi();
  return new Mux({
    tokenId: env("MUX_TOKEN_ID"),
    tokenSecret: env("MUX_TOKEN_SECRET"),
    webhookSecret: env("MUX_WEBHOOK_SECRET") ?? null,
    jwtSigningKey: env("MUX_SIGNING_KEY_ID") ?? null,
    jwtPrivateKey: env("MUX_SIGNING_PRIVATE_KEY") ?? null,
    logLevel: "off",
  });
}

export function muxProvider(): StreamingProvider {
  return createMuxProvider(createMuxClient(), { webhookSecret: env("MUX_WEBHOOK_SECRET") });
}

const vStreamResult = v.object({
  liveStreamId: v.string(),
  signedPlaybackId: v.string(),
  status: v.optional(v.string()),
  mirror: v.record(v.string(), v.any()),
});

/** A new Mux live stream for a creator (both playback policies, 60 s reconnect window). */
export const createStream = internalAction({
  args: { passthrough: v.string() },
  returns: vStreamResult,
  handler: async (_ctx, args): Promise<StreamResult> => {
    return await muxProvider().createStream({ passthrough: args.passthrough });
  },
});

/** Removes a Mux live stream (a duplicate made by two concurrent ensureChannel calls). */
export const deleteStream = internalAction({
  args: { muxLiveStreamId: v.string() },
  returns: v.null(),
  handler: async (_ctx, args): Promise<null> => {
    await muxProvider().deleteStream(args.muxLiveStreamId);
    return null;
  },
});

/** Turns ingest off (endSession) or back on (prepareSession, via the scheduler). */
export const setStreamEnabled = internalAction({
  args: { muxLiveStreamId: v.string(), enabled: v.boolean() },
  returns: v.null(),
  handler: async (_ctx, args): Promise<null> => {
    await muxProvider().setStreamEnabled(args.muxLiveStreamId, args.enabled);
    return null;
  },
});

/** The current stream key, fetched from Mux. Callers have already checked owner/admin. */
export const getStreamKey = internalAction({
  args: { muxLiveStreamId: v.string() },
  returns: v.string(),
  handler: async (_ctx, args): Promise<string> => {
    return await muxProvider().getStreamKey(args.muxLiveStreamId);
  },
});

/** Rotates the key on Mux and returns the new one. The old key stops working at once. */
export const resetStreamKey = internalAction({
  args: { muxLiveStreamId: v.string() },
  returns: v.string(),
  handler: async (_ctx, args): Promise<string> => {
    return await muxProvider().resetStreamKey(args.muxLiveStreamId);
  },
});

/**
 * A Mux direct upload for one video (Task 16's media.createVideoUpload, after it checked the
 * caller, the file and the origin): signed-only playback, `passthrough` = the media_assets
 * row, CORS for `corsOrigin`. The URL goes back to that caller only; nothing here stores,
 * schedules or logs it, and `mirror` has it stripped.
 */
export const createDirectUpload = internalAction({
  args: { corsOrigin: v.string(), passthrough: v.string() },
  returns: v.object({ uploadId: v.string(), uploadUrl: v.string(), mirror: v.record(v.string(), v.any()) }),
  handler: async (_ctx, args): Promise<{ uploadId: string; uploadUrl: string; mirror: Record<string, unknown> }> => {
    return await muxProvider().createDirectUpload({ corsOrigin: args.corsOrigin, passthrough: args.passthrough });
  },
});

/** Cancels a direct upload (media.cancelVideoUpload, after it checked the owner). */
export const cancelDirectUpload = internalAction({
  args: { uploadId: v.string() },
  returns: v.null(),
  handler: async (_ctx, args): Promise<null> => {
    await muxProvider().cancelDirectUpload(args.uploadId);
    return null;
  },
});

/** A signed playback token for a restricted session (Task 15's live.getPlaybackToken). */
export const createPlaybackToken = internalAction({
  args: {
    playbackId: v.string(),
    type: v.union(v.literal("video"), v.literal("thumbnail"), v.literal("storyboard")),
    expiresInSeconds: v.optional(v.number()),
  },
  returns: v.string(),
  handler: async (_ctx, args): Promise<string> => {
    requireMuxSigning();
    return await muxProvider().createPlaybackToken(args.playbackId, {
      type: args.type,
      expiresInSeconds: args.expiresInSeconds,
    });
  },
});

/**
 * The three tokens Mux Player needs for a signed playback ID (video, poster, storyboard),
 * for live.getPlaybackToken after it re-checked access. Signed locally: no Mux API call.
 * The tokens go back to that caller only; nothing stores, schedules or logs them.
 */
export const createPlaybackTokens = internalAction({
  args: { playbackId: v.string(), expiresInSeconds: v.number() },
  returns: v.object({ playback: v.string(), thumbnail: v.string(), storyboard: v.string() }),
  handler: async (_ctx, args): Promise<{ playback: string; thumbnail: string; storyboard: string }> => {
    requireMuxSigning();
    const provider = muxProvider();
    const sign = (type: "video" | "thumbnail" | "storyboard") =>
      provider.createPlaybackToken(args.playbackId, { type, expiresInSeconds: args.expiresInSeconds });
    const [playback, thumbnail, storyboard] = await Promise.all([sign("video"), sign("thumbnail"), sign("storyboard")]);
    return { playback, thumbnail, storyboard };
  },
});

function videoRenditions(asset: Mux.Video.Asset) {
  return (asset.static_renditions?.files ?? [])
    .filter((file) => file.ext === "mp4" || file.name?.endsWith(".mp4") || file.resolution === "highest")
    .map((file) => ({ ...file, status: file.status ?? asset.static_renditions?.status }));
}

/** Reuse the asset's MP4, or request one on the first authorized download. */
export const getVideoDownload = internalAction({
  args: { assetId: v.string(), playbackId: v.string(), expiresInSeconds: v.number(), title: v.string() },
  returns: vVideoDownload,
  handler: async (_ctx, { assetId, playbackId, expiresInSeconds, title }): Promise<VideoDownload> => {
    requireMuxSigning();
    const mux = createMuxClient();
    const asset = await mux.video.assets.retrieve(assetId);
    if (!asset.playback_ids?.some(({ id, policy }) => id === playbackId && policy === "signed")) {
      return fail("VALIDATION", "This video isn't available to download.");
    }
    const files = videoRenditions(asset);
    const file = files
      .filter((rendition) => rendition.status === "ready" && rendition.name?.endsWith(".mp4"))
      .sort((a, b) => (b.height ?? 0) - (a.height ?? 0) || (b.bitrate ?? 0) - (a.bitrate ?? 0))[0];
    if (file?.name !== undefined) {
      const name = title.normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 80).replace(/^-+|-+$/g, "");
      const token = await mux.jwt.signPlaybackId(playbackId, {
        type: "video",
        expiration: `${expiresInSeconds}s`,
        params: { download: name || "video" },
      });
      const url = new URL(`https://stream.mux.com/${encodeURIComponent(playbackId)}/${encodeURIComponent(file.name)}`);
      url.searchParams.set("token", token);
      return { status: "ready", url: url.href };
    }
    if (files.some((rendition) => rendition.status === "preparing") || asset.static_renditions?.status === "preparing") {
      return { status: "preparing" };
    }
    if (files.some((rendition) => rendition.resolution === "highest") || asset.static_renditions?.status === "errored") {
      return fail("VALIDATION", "This video couldn't be prepared for download.");
    }
    try {
      await mux.video.assets.createStaticRendition(assetId, { resolution: "highest" }, { maxRetries: 0 });
    } catch (error) {
      // Another request can create the rendition between our read and this POST.
      if (!(error instanceof Mux.APIError) || (error.status !== 400 && error.status !== 409)) throw error;
      const updated = await mux.video.assets.retrieve(assetId);
      if (!videoRenditions(updated).some((rendition) => rendition.resolution === "highest")) throw error;
    }
    return { status: "preparing" };
  },
});

/**
 * One-off cleanup for the signed-only ruling (Task 15 review C1): deletes the public
 * playback ID from every existing channel's Mux stream and forgets it on the row, so an ID
 * someone kept from an earlier public broadcast stops playing. Safe to run again. It
 * changes the owner's Mux account, so it is run by hand, only with the owner's OK:
 * `bunx convex run live/providers/mux/client:removePublicPlaybackIds`.
 * Returns how many channels it looked at and how many public IDs it deleted.
 */
export const removePublicPlaybackIds = internalAction({
  args: {},
  returns: v.object({ channels: v.number(), removed: v.number() }),
  handler: async (ctx): Promise<{ channels: number; removed: number }> => {
    requireMuxApi();
    const provider = muxProvider();
    let cursor: string | null = null;
    let channels = 0;
    let removed = 0;
    for (;;) {
      const page: { page: { streamId: Id<"live_streams">; muxLiveStreamId: string }[]; isDone: boolean; continueCursor: string } =
        await ctx.runQuery(internal.live.channel.channelsPage, { cursor });
      for (const channel of page.page) {
        channels++;
        removed += (await provider.removePublicPlaybackIds(channel.muxLiveStreamId)).length;
        await ctx.runMutation(internal.live.channel.forgetPublicPlaybackId, { streamId: channel.streamId });
      }
      if (page.isDone) break;
      cursor = page.continueCursor;
    }
    console.log(`removePublicPlaybackIds: ${removed} public playback IDs removed from ${channels} channels`);
    return { channels, removed };
  },
});

/**
 * A read-only check that the API credentials load: lists at most one live stream and
 * returns only how many came back. `bunx convex run live/providers/mux/client:checkCredentials`.
 */
export const checkCredentials = internalAction({
  args: {},
  returns: v.object({ ok: v.boolean(), liveStreamsSeen: v.number() }),
  handler: async (): Promise<{ ok: boolean; liveStreamsSeen: number }> => {
    requireMuxApi();
    const mux = new Mux({ tokenId: env("MUX_TOKEN_ID"), tokenSecret: env("MUX_TOKEN_SECRET"), logLevel: "off" });
    const page = await mux.video.liveStreams.list({ limit: 1 });
    return { ok: true, liveStreamsSeen: page.data.length };
  },
});
