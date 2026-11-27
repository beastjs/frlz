// The Go Live page's pure parts: the masked key, the "not set up" error, the prepare
// form's checks and the OBS settings. The server applies the same text rules
// (convex/live/rules.ts).
import { STREAMING_NOT_CONFIGURED } from '../../../convex/live/providers/mux/config'
import { sessionDescriptionProblem, sessionTitleProblem } from '../../../convex/live/rules'
import type { LiveStatus } from '../../../convex/lib/validators'
import { isBroadcasting } from '../../../convex/live/status'

export { SESSION_DESCRIPTION_MAX, SESSION_TITLE_MAX } from '../../../convex/live/rules'
export { STREAMING_NOT_CONFIGURED }

/** What a hidden key shows. Fixed length, so it says nothing about the real key. */
export const MASKED_KEY = '••••••••••••••••••••••••'

/** True for the error ensureChannel and the key actions throw without Mux credentials. */
export function isStreamingNotConfigured(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('data' in error)) return false
  const data = (error as { data: unknown }).data
  if (typeof data !== 'object' || data === null) return false
  const { code, message } = data as { code?: unknown; message?: unknown }
  return code === 'VALIDATION' && message === STREAMING_NOT_CONFIGURED
}

/** A VALIDATION error's own message (e.g. "Choose a username first"), or null. */
export function validationMessage(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('data' in error)) return null
  const data = (error as { data: unknown }).data
  if (typeof data !== 'object' || data === null) return null
  const { code, message } = data as { code?: unknown; message?: unknown }
  return code === 'VALIDATION' && typeof message === 'string' ? message : null
}

export interface PrepareFields {
  title: string
  description: string
}

export type PrepareErrors = Partial<Record<keyof PrepareFields, string>>

/** Field errors for the prepare form, after trimming; empty when it can be sent. */
export function prepareFormErrors(fields: PrepareFields): PrepareErrors {
  const errors: PrepareErrors = {}
  const title = sessionTitleProblem(fields.title.trim())
  if (title !== null) errors.title = title
  const description = sessionDescriptionProblem(fields.description.trim())
  if (description !== null) errors.description = description
  return errors
}

/** The prepare mutation's args: trimmed, with an empty description left out. */
export function prepareArgs(fields: PrepareFields): { title: string; description?: string } {
  const description = fields.description.trim()
  return { title: fields.title.trim(), ...(description === '' ? {} : { description }) }
}

/** How a session's status reads on the Go Live page. */
export function sessionStatusLabel(status: LiveStatus): string {
  switch (status) {
    case 'waiting':
      return 'Waiting for your encoder'
    case 'connecting':
      return 'Connecting'
    case 'live':
      return 'Live'
    case 'reconnecting':
      return 'Reconnecting'
    case 'ended':
      return 'Ended'
    case 'failed':
      return 'Failed'
  }
}

/** Recommended OBS output settings for Mux (1080p30). */
export const OBS_SETTINGS: readonly { label: string; value: string }[] = [
  { label: 'Resolution', value: '1920 × 1080' },
  { label: 'Frame rate', value: '30 fps' },
  { label: 'Video bitrate', value: '6,000 Kbps (6 Mbps)' },
  { label: 'Keyframe interval', value: '2 s' },
  { label: 'Rate control', value: 'CBR' },
  { label: 'Audio', value: 'AAC, 160 Kbps' },
]

/** Copy for a failed live action: the "not set up" state gets its own words; the rest use the shared error copy. */
export function liveErrorCopy(error: unknown): { title: string; description?: string } | null {
  if (isStreamingNotConfigured(error)) {
    return { title: `${STREAMING_NOT_CONFIGURED}.`, description: 'The Mux credentials for this site still need to be added.' }
  }
  const message = validationMessage(error)
  return message === null ? null : { title: message }
}

/**
 * True when the clipboard refused or doesn't exist: a NotAllowedError (permission, or the
 * write fell outside the click), or a TypeError (`navigator.clipboard` is undefined, as
 * over plain HTTP). Those get "select it and copy it instead" rather than a generic error.
 */
export function isClipboardUnavailable(error: unknown): boolean {
  if (error instanceof TypeError) return true
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'NotAllowedError'
}

/**
 * What the Go Live page says while ingest is paused after a broadcast ended (`ingestPaused`
 * with `reopensAt`), or null when it isn't paused. Minutes round up, so "about 1 minute"
 * is the least it says before reopening. Nothing beside a session that is still
 * broadcasting: that is a failed End, and the error toast already said so.
 */
export function pausedNotice({ reopensAt, now, sessionStatus, held = false }: { reopensAt: number | null; now: number; sessionStatus: LiveStatus | null; held?: boolean }): string | null {
  // An admin ended the last broadcast (Task 19): no automatic reopening.
  if (held && sessionStatus === null) return 'An admin ended your last broadcast. Your channel stays closed until you prepare a new broadcast.'
  if (reopensAt === null) return null
  if (sessionStatus !== null && isBroadcasting(sessionStatus)) return null
  if (sessionStatus !== null) return 'Reopening your channel for this broadcast. If OBS can’t connect yet, wait a moment and try again.'
  if (reopensAt <= now) return 'Reopening your channel is taking longer than usual. Prepare a broadcast to try again now.'
  const minutes = Math.max(1, Math.ceil((reopensAt - now) / 60_000))
  return `Your channel reopens in about ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}, or prepare a broadcast to reopen it now.`
}

/** The toast for a failed End or Discard: the "not set up" or VALIDATION copy, else a plain "try again". */
export function endFailureCopy(error: unknown, { waiting }: { waiting: boolean }): { title: string; description?: string } {
  return liveErrorCopy(error) ?? { title: waiting ? "Couldn't discard the broadcast" : "Couldn't end the broadcast", description: 'Try again in a moment.' }
}
