// How a broadcast's state reads: the status pill on the Go Live page and live post cards,
// the hint under it, and the line a live announcement or replay card shows. Pure.
import type { Id } from '../../../convex/_generated/dataModel'
import type { LiveStatus, PostType, PostVisibility } from '../../../convex/lib/validators'
import type { ReplayStatus } from '../../../convex/live/schema'
import type { LivePostInfo } from '../../../convex/posts/types'

/** `live` uses the live color; `pending` is a live state on its way (connecting, reconnecting). */
export type PillTone = 'live' | 'pending' | 'neutral' | 'danger'

const PILL: Record<LiveStatus, { label: string; tone: PillTone }> = {
  waiting: { label: 'Waiting', tone: 'neutral' },
  connecting: { label: 'Connecting', tone: 'pending' },
  live: { label: 'Live', tone: 'live' },
  reconnecting: { label: 'Reconnecting', tone: 'pending' },
  ended: { label: 'Ended', tone: 'neutral' },
  failed: { label: 'Failed', tone: 'danger' }
}

/** The pill for `status`. Only a live session's dot pulses. */
export function statusPill(status: LiveStatus): { label: string; tone: PillTone; pulse: boolean } {
  return { ...PILL[status], pulse: status === 'live' }
}

/**
 * What the creator is told under the pill, or null when the pill says it all.
 * `encoderDropped`: still connecting, but the encoder disconnected before going live.
 */
export function sessionStatusHint(
  status: LiveStatus,
  { encoderDropped = false }: { encoderDropped?: boolean } = {}
): string | null {
  switch (status) {
    case 'waiting':
      return 'Start streaming from OBS and this broadcast goes live.'
    case 'connecting':
      return encoderDropped
        ? 'Your encoder disconnected before you went live. Start streaming again in OBS. If it doesn’t reconnect within 90 seconds, this broadcast ends.'
        : 'OBS is connected. You go live as soon as Mux starts receiving video.'
    case 'live':
      return 'You’re live. Your followers can see your broadcast in their feed.'
    case 'reconnecting':
      return 'Your encoder dropped. The broadcast stays open for 60 seconds while OBS reconnects.'
    case 'failed':
      return 'Something went wrong with this broadcast. End it and prepare a new one.'
    case 'ended':
      return null
  }
}

/** `42 sec`, `12 min`, `1 hr 5 min`: how long a broadcast ran, or null without both ends. */
export function broadcastDuration(startedAt: number | null, endedAt: number | null): string | null {
  if (startedAt === null || endedAt === null) return null
  const seconds = Math.max(0, Math.round((endedAt - startedAt) / 1000))
  if (seconds < 60) return `${seconds} sec`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `${hours} hr` : `${hours} hr ${rest} min`
}

/** Where a finished broadcast's replay is, for its creator. */
export function replayNote(replayStatus: ReplayStatus | null): string | null {
  switch (replayStatus) {
    case 'processing':
      return 'The replay is being prepared.'
    case 'ready':
      return 'The replay is ready.'
    case 'failed':
      return "The replay couldn't be saved."
    default:
      return null
  }
}

/**
 * The broadcast line on a live announcement or replay card: its pill (`replay` for a replay
 * post), a short status line (how long it has been live, as of `now`) and the action, or
 * null for any other post.
 */
export function livePostSummary(
  type: PostType,
  live: LivePostInfo | null | undefined,
  now: number
): { status: LiveStatus | 'replay'; meta: string; action: 'Watch' | 'Replay' | null } | null {
  if (live === null || live === undefined) return null
  const duration = broadcastDuration(live.startedAt, live.endedAt)
  const replayReady = live.replayStatus === 'ready'
  if (type === 'replay') {
    if (live.replayStatus === 'failed') return { status: 'replay', meta: 'Replay unavailable', action: null }
    return {
      status: 'replay',
      meta: duration === null ? 'Recorded broadcast' : `${duration} long`,
      action: replayReady ? 'Replay' : null
    }
  }
  if (type !== 'live_announcement') return null
  if (live.status === 'live') {
    const since = broadcastDuration(live.startedAt, Math.max(now, live.startedAt ?? now))
    return {
      status: 'live',
      meta: since === null || since.endsWith('sec') ? 'Just started' : `Started ${since} ago`,
      action: 'Watch'
    }
  }
  if (live.status === 'reconnecting') return { status: 'reconnecting', meta: 'Reconnecting…', action: 'Watch' }
  if (live.status === 'connecting' || live.status === 'waiting')
    return { status: live.status, meta: 'Starting…', action: null }
  const streamed = duration === null ? 'Broadcast ended' : `Streamed for ${duration}`
  if (live.replayStatus === 'processing')
    return { status: live.status, meta: `${streamed} · Replay coming soon`, action: null }
  return { status: live.status, meta: streamed, action: replayReady ? 'Replay' : null }
}

/** Where a live card's Watch goes: the session's watch page (`/live/:sessionId`), live or replay. */
export function watchPath(sessionId: string): string {
  return `/live/${encodeURIComponent(sessionId)}`
}

/** The parts of a SessionView the Go Live page announces. */
export interface StatusSession {
  sessionId: string
  status: LiveStatus
  encoderDropped: boolean
  replayStatus: ReplayStatus | null
  endedReason: 'never_live' | null
}

/** Why a broadcast closed on its own before it went live (the encoder dropped while connecting). */
export const CLOSED_BEFORE_LIVE = 'Your encoder disconnected before you went live, so the broadcast was closed.'

/** True for a last broadcast that was closed because its encoder dropped before going live. */
export function closedBeforeLive(session: Pick<StatusSession, 'status' | 'endedReason'> | null): boolean {
  return session !== null && session.status === 'ended' && session.endedReason === 'never_live'
}

/**
 * What the Prepare form starts with: the details of a broadcast that closed before it went
 * live, so trying again takes one click. Null otherwise (the form starts empty).
 */
export interface PrepareDefaults {
  title: string
  description: string
  visibility: PostVisibility
  categoryId?: Id<'categories'>
}

export function prepareDefaults(
  last:
    | (Pick<StatusSession, 'status' | 'endedReason'> &
        Omit<PrepareDefaults, 'description'> & { description: string | null })
    | null
): PrepareDefaults | null {
  if (last === null || !closedBeforeLive(last)) return null
  return {
    title: last.title,
    description: last.description ?? '',
    visibility: last.visibility,
    ...(last.categoryId === undefined ? {} : { categoryId: last.categoryId })
  }
}

/** What the Go Live page's status says: about the open session, else the last broadcast. */
export interface BroadcastStatus {
  sessionId: string
  open: boolean
  status: LiveStatus
  text: string
}

/** The sentence a screen reader hears for the page's broadcast, or null when there is none. */
export function broadcastStatus(open: StatusSession | null, last: StatusSession | null): BroadcastStatus | null {
  if (open !== null) {
    const dropped = open.status === 'connecting' && open.encoderDropped ? ' Your encoder disconnected.' : ''
    return {
      sessionId: open.sessionId,
      open: true,
      status: open.status,
      text: `Broadcast status: ${statusPill(open.status).label}.${dropped}`
    }
  }
  if (last !== null) {
    if (closedBeforeLive(last))
      return {
        sessionId: last.sessionId,
        open: false,
        status: last.status,
        text: `Broadcast closed. ${CLOSED_BEFORE_LIVE}`
      }
    const note = replayNote(last.replayStatus)
    return {
      sessionId: last.sessionId,
      open: false,
      status: last.status,
      text: note === null ? 'Broadcast ended.' : `Broadcast ended. ${note}`
    }
  }
  return null
}

/**
 * What to announce when the page's broadcast status goes from `previous` to `next`, or
 * null. Nothing on first load (`previous` undefined) or without a change. A change to the
 * same broadcast is spoken (connecting → live, live → ended, replay ready). A different
 * one is spoken only when the encoder opened it; one you just prepared, or the last
 * broadcast reappearing after a discard, already has its toast.
 */
export function statusAnnouncement(
  previous: BroadcastStatus | null | undefined,
  next: BroadcastStatus | null
): string | null {
  if (previous === undefined || next === null || previous?.text === next.text) return null
  if (previous !== null && previous.sessionId === next.sessionId) return next.text
  return next.open && next.status !== 'waiting' ? next.text : null
}
