// Pure helpers for watching: the /live grid, the watch page (/live/:sessionId) and the
// profile's Live and Replays tabs. The server decides who may watch (convex/live/access.ts);
// these only word what it said.
import type { LiveStatus } from '../../../convex/lib/validators'
import type { ViewerPhase } from '../../../convex/live/types'
import type { IconName } from '../icons/icons'
import { errorCodeOf, errorMessage } from '../errors'
import { VIEWER_COUNT_CAP } from '../../../convex/live/viewerRules'
import { validationMessage } from './goLive'
import { broadcastDuration } from './status'

export const LIVE_SESSION_ROUTE = '/live/:sessionId'

/** Fresh playback tokens are fetched this long before the current set runs out. */
export const TOKEN_REFRESH_EARLY_MS = 5 * 60_000

/** How long to wait before asking live.getPlaybackToken again. */
export function tokenRefreshDelay(expiresAt: number, now: number): number {
  return Math.max(0, expiresAt - now - TOKEN_REFRESH_EARLY_MS)
}

/** What the player area says when there is nothing to play; null when there is. */
export function phaseNotice(phase: ViewerPhase): { title: string; body: string; icon: IconName } | null {
  switch (phase) {
    case 'upcoming':
      return { title: 'Starting soon', body: 'The broadcast begins here as soon as the stream goes live.', icon: 'broadcast' }
    case 'replay_processing':
      return { title: 'The replay is being prepared', body: 'This broadcast has ended. Its replay plays here once it is ready.', icon: 'video' }
    case 'replay_unavailable':
      return { title: 'Replay unavailable', body: "This broadcast has ended and there's no replay to watch.", icon: 'video' }
    default:
      return null
  }
}

/** Why the viewer can't watch, with the creator's username. */
export function deniedCopy(reason: 'followers_only' | 'banned', username: string): { title: string; body: string; icon: IconName } {
  if (reason === 'banned') {
    return { title: "You can't watch this broadcast", body: `@${username} has removed you from their streams.`, icon: 'ban' }
  }
  return { title: `For followers of @${username}`, body: `Follow @${username} to watch their broadcasts.`, icon: 'lock' }
}

const COUNT = new Intl.NumberFormat('en-US')

const COMPACT_UNITS = [
  { size: 1e9, suffix: 'B' },
  { size: 1e6, suffix: 'M' },
  { size: 1e3, suffix: 'K' },
] as const

/**
 * A count in at most four characters: 999, 1.2K, 12K, 120K, 1.2M. One decimal only under
 * 10 of a unit, and always rounded down, so a count never shows more than it is.
 */
export function compactCount(count: number): string {
  const n = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0
  for (const unit of COMPACT_UNITS) {
    if (n < unit.size) continue
    const value = n / unit.size
    const shown = value < 10 ? Math.floor(value * 10) / 10 : Math.floor(value)
    return `${shown}${unit.suffix}`
  }
  return String(n)
}


/**
 * A viewer count as shown: compact, and "5K+" for a room the server stored as over its
 * counting cap (VIEWER_COUNT_CAP + 1).
 */
export function audienceCount(count: number): string {
  return count > VIEWER_COUNT_CAP ? `${compactCount(VIEWER_COUNT_CAP)}+` : compactCount(count)
}

/** The whole number, for screen readers: "1,240 people watching". */
export function viewerCountSpoken(count: number): string {
  if (count <= 0) return 'No one watching'
  if (count > VIEWER_COUNT_CAP) return `More than ${COUNT.format(VIEWER_COUNT_CAP)} people watching`
  return count === 1 ? '1 person watching' : `${COUNT.format(count)} people watching`
}

/** The line under a broadcast's title: how long it has been on, or how long it ran. */
export function sessionMeta(session: { status: LiveStatus; startedAt: number | null; endedAt: number | null }, now: number): string {
  if (session.status === 'reconnecting') return 'Reconnecting…'
  if (session.status === 'live') {
    const since = broadcastDuration(session.startedAt, Math.max(now, session.startedAt ?? now))
    return since === null || since.endsWith('sec') ? 'Just started' : `Started ${since} ago`
  }
  if (session.status === 'ended' || session.status === 'failed') {
    const ran = broadcastDuration(session.startedAt, session.endedAt)
    return ran === null ? 'Broadcast ended' : `Streamed for ${ran}`
  }
  return 'Not live yet'
}

/** The browser tab while watching. */
export function viewerTitle(title: string, displayName: string): string {
  return `${title} · ${displayName}`
}

/** What the player area says when live.getPlaybackToken refused: its own words for VALIDATION. */
export function playbackErrorMessage(error: unknown): string {
  return validationMessage(error) ?? errorMessage(errorCodeOf(error))
}

/** The server's refusals: trying again won't change the answer. */
const PERMANENT_TOKEN_ERRORS: ReadonlySet<string> = new Set(['VALIDATION', 'NOT_FOUND', 'FORBIDDEN', 'BANNED', 'UNAUTHENTICATED'])

/**
 * True when live.getPlaybackToken refused for good (a ConvexError with one of those
 * codes): stop retrying and say why. A network or unknown error is worth another try.
 */
export function isPermanentTokenError(error: unknown): boolean {
  const code = errorCodeOf(error)
  return code !== undefined && PERMANENT_TOKEN_ERRORS.has(code)
}

/** Waits between tries when live.getPlaybackToken fails; after the last, every 60 s. */
export const TOKEN_RETRY_MS: readonly number[] = [5_000, 15_000, 60_000]

/**
 * How long to wait before trying again after `attempt` (0-based) failures, or null to
 * stop. A first fetch (`expiresAt` null) keeps trying; a refresh keeps trying until the
 * tokens in use run out (the last try lands at that moment).
 */
export function tokenRetryDelay(attempt: number, now: number, expiresAt: number | null): number | null {
  const wait = TOKEN_RETRY_MS[attempt] ?? TOKEN_RETRY_MS[TOKEN_RETRY_MS.length - 1]!
  if (expiresAt === null) return wait
  const left = expiresAt - now
  return left <= 0 ? null : Math.min(wait, left)
}

/** The last broadcast's audience on Go Live: "Peak 1,240 viewers", or null if no one came. */
export function peakViewersLabel(peak: number): string | null {
  if (peak <= 0) return null
  if (peak > VIEWER_COUNT_CAP) return `Peak ${COUNT.format(VIEWER_COUNT_CAP)}+ viewers`
  return peak === 1 ? 'Peak 1 viewer' : `Peak ${COUNT.format(peak)} viewers`
}
