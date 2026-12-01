// Whether this deployment has its Mux credentials. Read with process.env (fine in queries,
// mutations and actions alike), so the Go Live page can say "Streaming isn't set up yet"
// before anyone clicks. Never returns or logs a value.
import { fail } from "../../../lib/errors";
import { MUX_API_ENV, MUX_SIGNING_ENV, MUX_WEBHOOK_ENV } from "./types";

/** The message every "no Mux credentials" error carries; the UI matches on it (src/lib/live). */
export const STREAMING_NOT_CONFIGURED = "Streaming isn't set up yet";

function isSet(name: string): boolean {
  return (process.env[name] ?? "").trim() !== "";
}

/** True when MUX_TOKEN_ID and MUX_TOKEN_SECRET are both set. */
export function muxApiConfigured(): boolean {
  return MUX_API_ENV.every(isSet);
}

/** `VALIDATION` with STREAMING_NOT_CONFIGURED unless the Mux API credentials are set. */
export function requireMuxApi(): void {
  if (!muxApiConfigured()) fail("VALIDATION", STREAMING_NOT_CONFIGURED);
}

/** The message a missing MUX_SIGNING_KEY_ID / MUX_SIGNING_PRIVATE_KEY error carries. */
export const PLAYBACK_SIGNING_NOT_CONFIGURED = "Private playback isn't set up yet";

/** True when MUX_SIGNING_KEY_ID and MUX_SIGNING_PRIVATE_KEY are both set. */
export function muxSigningConfigured(): boolean {
  return MUX_SIGNING_ENV.every(isSet);
}

/** `VALIDATION` with PLAYBACK_SIGNING_NOT_CONFIGURED unless the signing key is set. */
export function requireMuxSigning(): void {
  if (!muxSigningConfigured()) fail("VALIDATION", PLAYBACK_SIGNING_NOT_CONFIGURED);
}

/** MUX_WEBHOOK_SECRET, or "" when unset (verification then fails closed). Never logged. */
export function muxWebhookSecret(): string {
  return (process.env[MUX_WEBHOOK_ENV] ?? "").trim();
}
