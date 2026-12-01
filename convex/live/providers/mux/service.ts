// The Mux StreamingProvider. It takes a ready `@mux/ts` client (built in client.ts, the
// "use node" file) so tests can hand it one with a mocked fetch; this file only imports
// the SDK's types. Only getStreamKey / resetStreamKey return a key; every other result is
// IDs plus a mirror copy with secrets stripped.
import type Mux from "@mux/ts";
import type {
  AssetResult,
  CreateStreamInput,
  DirectUploadInput,
  DirectUploadResult,
  PlaybackTokenOptions,
  StreamingProvider,
  StreamResult,
  WebhookEvent,
} from "../types";
import { stripSecrets } from "./sanitize";
import { MUX_RECONNECT_WINDOW_SECONDS, type MuxPlaybackPolicy } from "./types";
import { verifyMuxWebhook } from "./webhooks";

// Playback is signed-only (plan ruling, Task 15 review C1): a creator's stream is
// persistent, so a public playback ID would keep playing every later broadcast, however
// restricted, for anyone who once had it. Assets (replays, uploads) are signed-only too.
const SIGNED_ONLY: MuxPlaybackPolicy[] = ["signed"];
const DEFAULT_TOKEN_SECONDS = 3600;
/** How long a direct upload's URL lasts: a 2 GB file on a slow connection takes a while. */
const DIRECT_UPLOAD_TIMEOUT_SECONDS = 6 * 3600;

type PlaybackIds = ReadonlyArray<{ id: string; policy: string }> | undefined;

function playbackIdFor(ids: PlaybackIds, policy: MuxPlaybackPolicy): string | undefined {
  return ids?.find((entry) => entry.policy === policy)?.id;
}

function toStreamResult(stream: Mux.Video.LiveStream): StreamResult {
  const signedPlaybackId = playbackIdFor(stream.playback_ids, "signed");
  if (signedPlaybackId === undefined) {
    throw new Error(`Mux live stream ${stream.id} is missing a signed playback ID`);
  }
  return {
    liveStreamId: stream.id,
    signedPlaybackId,
    status: stream.status,
    mirror: stripSecrets(stream as unknown as Record<string, unknown>),
  };
}

export interface MuxProviderOptions {
  /** MUX_WEBHOOK_SECRET; verifyWebhook fails without it. */
  webhookSecret?: string;
}

export function createMuxProvider(mux: Mux, options: MuxProviderOptions = {}): StreamingProvider {
  return {
    async createStream(input: CreateStreamInput): Promise<StreamResult> {
      // No SDK retries: a POST that timed out may still have made a stream, and a retry
      // would make a second one.
      const stream = await mux.video.liveStreams.create(
        {
          playback_policies: SIGNED_ONLY,
          reconnect_window: MUX_RECONNECT_WINDOW_SECONDS,
          latency_mode: "low",
          new_asset_settings: { playback_policies: SIGNED_ONLY },
          ...(input.passthrough !== undefined ? { passthrough: input.passthrough } : {}),
        },
        { maxRetries: 0 },
      );
      return toStreamResult(stream);
    },

    async getStream(streamId: string): Promise<StreamResult> {
      return toStreamResult(await mux.video.liveStreams.retrieve(streamId));
    },

    async removePublicPlaybackIds(streamId: string): Promise<string[]> {
      // Mux can't change an existing stream's new-asset policies, so only the stream's own
      // public IDs go; its future recordings may still get one, which nothing here reads.
      const stream = await mux.video.liveStreams.retrieve(streamId);
      const publicIds = (stream.playback_ids ?? []).filter((entry) => entry.policy === "public").map((entry) => entry.id);
      for (const playbackId of publicIds) await mux.video.liveStreams.deletePlaybackId(streamId, playbackId);
      return publicIds;
    },

    async deleteStream(streamId: string): Promise<void> {
      await mux.video.liveStreams.delete(streamId);
    },

    async setStreamEnabled(streamId: string, enabled: boolean): Promise<void> {
      // Enabling an enabled stream (or disabling a disabled one) is harmless at Mux. The
      // app retries a failed re-enable itself, on a backoff (live/channel.ts).
      if (enabled) await mux.video.liveStreams.enable(streamId, { maxRetries: 0 });
      else await mux.video.liveStreams.disable(streamId, { maxRetries: 0 });
    },

    async getStreamKey(streamId: string): Promise<string> {
      return (await mux.video.liveStreams.retrieve(streamId)).stream_key;
    },

    async resetStreamKey(streamId: string): Promise<string> {
      return (await mux.video.liveStreams.resetStreamKey(streamId)).stream_key;
    },

    async createPlaybackToken(playbackId: string, opts: PlaybackTokenOptions): Promise<string> {
      // RS256 with MUX_SIGNING_KEY_ID / MUX_SIGNING_PRIVATE_KEY, given to the client in
      // client.ts. `aud` is "v" for video, "t" for a thumbnail and "s" for a storyboard; `kid` and `sub` are set.
      const seconds = opts.expiresInSeconds ?? DEFAULT_TOKEN_SECONDS;
      return await mux.jwt.signPlaybackId(playbackId, { type: opts.type, expiration: `${seconds}s` });
    },

    async createDirectUpload(input: DirectUploadInput): Promise<DirectUploadResult> {
      // No SDK retries, as for createStream: a timed-out POST may still have made one.
      const upload = await mux.video.uploads.create(
        {
          cors_origin: input.corsOrigin,
          timeout: DIRECT_UPLOAD_TIMEOUT_SECONDS,
          new_asset_settings: {
            playback_policies: SIGNED_ONLY,
            ...(input.passthrough !== undefined ? { passthrough: input.passthrough } : {}),
          },
        },
        { maxRetries: 0 },
      );
      if (upload.url === undefined) throw new Error(`Mux upload ${upload.id} has no URL`);
      return { uploadId: upload.id, uploadUrl: upload.url, mirror: stripSecrets(upload as unknown as Record<string, unknown>) };
    },

    async cancelDirectUpload(uploadId: string): Promise<void> {
      await mux.video.uploads.cancel(uploadId, { maxRetries: 0 });
    },

    async getAsset(assetId: string): Promise<AssetResult> {
      const asset = await mux.video.assets.retrieve(assetId);
      return {
        assetId: asset.id,
        status: asset.status,
        liveStreamId: asset.live_stream_id,
        signedPlaybackId: playbackIdFor(asset.playback_ids, "signed"),
        durationSeconds: asset.duration,
        mirror: stripSecrets(asset as unknown as Record<string, unknown>),
      };
    },

    async verifyWebhook(headers: Headers, body: string): Promise<WebhookEvent> {
      return await verifyMuxWebhook(headers, body, options.webhookSecret ?? "");
    },
  };
}
