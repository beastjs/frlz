// The one door into the `mux` component (Review Focus 5). The component stores whole Mux
// payloads in `raw`, and a live-stream payload carries `stream_key` (simulcast targets
// carry theirs too). A direct upload carries its `url`, a capability to upload into the
// Mux account (Task 16), which the component would also copy into `uploadUrl`. Every write into the component goes through a helper here, which runs
// `stripSecrets` first; nothing else in the app calls the component's upsert/record
// mutations. The component's queries are read only server-side, never exposed to clients,
// and permissions never read the mirror.
import { components } from "../../../_generated/api";
import type { ActionCtx, MutationCtx } from "../../../_generated/server";

/** Key names that hold a secret: stream keys, SRT passphrases and anything called *secret*. */
const SECRET_KEY = /stream_?key|secret|passphrase/i;

/** True when `key` names a secret `stripSecrets` removes. */
export function isSecretKey(key: string): boolean {
  return SECRET_KEY.test(key);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * True when `value` is a Mux direct upload: it has a `cors_origin`, or a `timeout` with
 * `new_asset_settings` (a live stream has the latter but never a `timeout`).
 */
function isDirectUpload(value: Record<string, unknown>): boolean {
  return "cors_origin" in value || ("timeout" in value && "new_asset_settings" in value);
}

/**
 * A deep copy of `payload` without any key that names a secret (`stream_key`,
 * `*stream_key*`, `*secret*`, `*passphrase*`, any case), at any depth, arrays included,
 * and without a direct upload's `url`: on an object that looks like an upload, or the
 * `data` of a `video.upload.*` event. The input is not changed.
 */
export function stripSecrets<T>(payload: T): T {
  return strip(payload, false) as T;
}

function strip(payload: unknown, isUpload: boolean): unknown {
  if (Array.isArray(payload)) return payload.map((item) => strip(item, false));
  if (!isPlainRecord(payload)) return payload;
  const upload = isUpload || isDirectUpload(payload);
  const uploadEvent = typeof payload.type === "string" && payload.type.startsWith("video.upload.");
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (isSecretKey(key) || value === undefined) continue;
    if (upload && key === "url") continue;
    out[key] = strip(value, uploadEvent && key === "data");
  }
  return out;
}

type MirrorCtx = Pick<ActionCtx, "runMutation"> | Pick<MutationCtx, "runMutation">;

// Both contexts' runMutation accept a component mutation reference and its args.
function run(ctx: MirrorCtx): ActionCtx["runMutation"] {
  return ctx.runMutation as ActionCtx["runMutation"];
}

/** Upsert a Mux live stream into the mirror (`liveStreams`), secrets stripped. */
export async function mirrorLiveStream(ctx: MirrorCtx, liveStream: Record<string, unknown>): Promise<string> {
  return await run(ctx)(components.mux.sync.upsertLiveStreamFromPayloadPublic, { liveStream: stripSecrets(liveStream) });
}

/** Upsert a Mux asset into the mirror (`assets`), secrets stripped (Tasks 14 and 16). */
export async function mirrorAsset(ctx: MirrorCtx, asset: Record<string, unknown>): Promise<string> {
  return await run(ctx)(components.mux.sync.upsertAssetFromPayloadPublic, { asset: stripSecrets(asset) });
}

/**
 * Upsert a Mux direct upload into the mirror (`uploads`), secrets stripped and its `url`
 * (a capability to upload into the account) always removed, so `uploadUrl` stays empty (Task 16).
 */
export async function mirrorUpload(ctx: MirrorCtx, upload: Record<string, unknown>): Promise<string> {
  const { url: _url, ...withoutUrl } = upload;
  return await run(ctx)(components.mux.sync.upsertUploadFromPayloadPublic, { upload: stripSecrets(withoutUrl) });
}

/**
 * Record a Mux webhook event in the mirror (`events`), secrets stripped (Task 14). The
 * component dedupes by event ID.
 */
export async function recordMuxEvent(
  ctx: MirrorCtx,
  event: Record<string, unknown>,
  verified: boolean,
): Promise<{ eventDocId: string; alreadyProcessed: boolean }> {
  return await run(ctx)(components.mux.sync.recordWebhookEventPublic, { event: stripSecrets(event), verified });
}
