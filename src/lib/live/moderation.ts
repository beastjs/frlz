// Live moderation on screen (Task 19): what a message's menu offers, the chat settings'
// choices, the timed-out countdown, and how the moderation log reads. The server decides
// who may do what (convex/moderation/rules.ts, shared here); these only hide what it
// would refuse. Pure, so it is typechecked and tested.
import type { ChatMessageView, ChatView } from '../../../convex/chat/types'
import { TIMED_OUT } from '../../../convex/chat/rules'
import type { ChatMode } from '../../../convex/live/types'
import { SLOW_MODE_SECONDS, TIMEOUT_SECONDS } from '../../../convex/moderation/rules'
import type { LogEntry, LogPerson } from '../../../convex/moderation/types'
import { errorCodeOf } from '../errors'
import { retryAfterOf } from './chat'

/** What a message's ⋯ menu offers. */
export interface MessageMenu {
  /** Your own message: the menu says Delete (it isn't moderation) and offers nothing else. */
  own: boolean
  remove: boolean
  /** The timeouts on offer (seconds): none once the broadcast has ended. */
  timeouts: readonly number[]
  ban: boolean
}

/**
 * The menu for `message`, or null when there is none (still on its way, or nothing you
 * may do to it).
 * - Your own message: Delete, for anyone (it isn't moderation).
 * - Someone else's, when you can moderate: Remove when the server says `removable` (an
 *   admin removes anything), and Time out and Ban when it says `moderatable` (never the
 *   creator, an admin, or for a moderator another moderator). No timeouts once it ended.
 */
export function messageMenu(view: Pick<ChatView, 'canModerate' | 'state'>, message: ChatMessageView, pending: boolean): MessageMenu | null {
  if (pending) return null
  if (message.isOwn) return { own: true, remove: true, timeouts: [], ban: false }
  if (!view.canModerate || !(message.removable || message.moderatable)) return null
  const act = message.moderatable && !message.byCreator
  return { own: false, remove: message.removable, timeouts: act && view.state === 'open' ? TIMEOUT_SECONDS : [], ban: act }
}

/** Whether a timeout ending at `until` (ms; null for none) still holds at `now`. */
export function isTimedOut(until: number | null, now: number): boolean {
  return until !== null && until > now
}

/** How far apart two ends of one timeout can be (a refusal's client-time end against the server's). */
const SAME_TIMEOUT_MS = 5000

/** Whether `until` is the timeout already announced (`said`), so it isn't said twice. */
export function sameTimeout(said: number | null, until: number): boolean {
  return said !== null && Math.abs(said - until) < SAME_TIMEOUT_MS
}

const plural = (count: number, unit: string) => `${count} ${unit}${count === 1 ? '' : 's'}`

/** "1 minute", "5 minutes": how long a timeout lasts. */
export function durationLabel(seconds: number): string {
  return seconds % 60 === 0 ? plural(seconds / 60, 'minute') : plural(seconds, 'second')
}

export const TIMEOUT_OPTIONS: readonly { seconds: number; label: string }[] = TIMEOUT_SECONDS.map((seconds) => ({
  seconds,
  label: durationLabel(seconds),
}))

export const SLOW_MODE_OPTIONS: readonly { seconds: number; label: string }[] = SLOW_MODE_SECONDS.map((seconds) => ({
  seconds,
  label: seconds === 0 ? 'Off' : `${seconds}s`,
}))

export const CHAT_MODE_OPTIONS: readonly { mode: ChatMode; label: string; hint: string }[] = [
  { mode: 'open', label: 'Everyone', hint: 'Anyone who can watch' },
  { mode: 'followers', label: 'Followers', hint: 'People who follow you' },
  { mode: 'disabled', label: 'Off', hint: 'Only you can send' },
]

/** The settings trigger's accessible name: what is on, so it is heard without opening it. */
export function chatSettingsSummary(mode: ChatMode, slowModeSeconds: number): string {
  const on = [
    mode === 'followers' ? 'followers only' : mode === 'disabled' ? 'chat off' : null,
    slowModeSeconds > 0 ? `slow mode ${slowModeSeconds}s` : null,
  ].filter((part) => part !== null)
  return on.length === 0 ? 'Chat settings' : `Chat settings: ${on.join(', ')}`
}

/** The short text beside the settings icon while something is on ("Followers · Slow 10s"), else null. */
export function chatSettingsChip(mode: ChatMode, slowModeSeconds: number): string | null {
  const on = [
    mode === 'followers' ? 'Followers' : mode === 'disabled' ? 'Chat off' : null,
    slowModeSeconds > 0 ? `Slow ${slowModeSeconds}s` : null,
  ].filter((part) => part !== null)
  return on.length === 0 ? null : on.join(' · ')
}

/** "45s", or "4m 59s" from a minute up: the countdown as it ticks. */
export function countdownText(seconds: number): string {
  if (seconds < 60) return `${seconds}s`
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`
}

/** The timed-out banner, ticking. */
export function timedOutBanner(seconds: number): string {
  return `You're timed out for ${countdownText(seconds)}`
}

/** Said once when the timeout starts (the live region): whole minutes, rounded up, so it isn't read each second. */
export function timedOutSpoken(seconds: number): string {
  const wait = seconds >= 60 ? plural(Math.ceil(seconds / 60), 'minute') : plural(seconds, 'second')
  return `You're timed out for ${wait}. You can still watch.`
}

/**
 * A refusal because you're timed out (BANNED "You're timed out" with `retryAfter`): when
 * it ends, in client time. Null for anything else, a ban included.
 */
export function timeoutFailure(error: unknown, now: number): { until: number } | null {
  if (errorCodeOf(error) !== 'BANNED') return null
  const data = (error as { data?: { message?: unknown } }).data
  if (data?.message !== TIMED_OUT) return null
  const retryAfter = retryAfterOf(error)
  return retryAfter === undefined ? null : { until: now + retryAfter }
}

const who = (person: LogPerson | null) => {
  if (person !== null && 'staff' in person) return 'an admin'
  return person === null || person.username === null ? 'a deleted account' : `@${person.username}`
}
const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** One line of the moderation log: who did what, to whom. */
export function logLine(entry: LogEntry): string {
  const actor = capitalized(who(entry.moderator))
  const target = who(entry.target)
  const seconds = entry.detail !== null && 'seconds' in entry.detail ? entry.detail.seconds : 0
  switch (entry.action) {
    case 'timeout':
      return `${actor} timed out ${target} for ${durationLabel(seconds)}`
    case 'clear_timeout':
      return `${actor} lifted ${target}'s timeout`
    case 'ban':
      return `${actor} banned ${target}`
    case 'unban':
      return `${actor} unbanned ${target}`
    case 'remove_chat_message':
      return `${actor} removed a message by ${target}`
    case 'add_moderator':
      return `${actor} made ${target} a moderator`
    case 'remove_moderator':
      return `${actor} removed ${target}'s moderator role`
    case 'set_chat_mode': {
      const mode = entry.detail !== null && 'chatMode' in entry.detail ? entry.detail.chatMode : 'open'
      if (mode === 'followers') return `${actor} set chat to followers only`
      if (mode === 'disabled') return `${actor} turned chat off`
      return `${actor} opened chat to everyone`
    }
    case 'set_slow_mode':
      return seconds === 0 ? `${actor} turned slow mode off` : `${actor} set slow mode to ${seconds}s`
    case 'emergency_end':
      // Staff stay anonymous to creators; the reason is shown beside it.
      return 'An admin ended a broadcast'
    default:
      return `${actor} took a moderation action`
  }
}

/** The icon beside a log line. */
export function logIcon(action: LogEntry['action']): 'circle-alert' | 'ban' | 'volume-x' | 'trash' | 'users' | 'settings' {
  switch (action) {
    case 'emergency_end':
      return 'circle-alert'
    case 'ban':
    case 'unban':
      return 'ban'
    case 'timeout':
    case 'clear_timeout':
      return 'volume-x'
    case 'remove_chat_message':
      return 'trash'
    case 'add_moderator':
    case 'remove_moderator':
      return 'users'
    case 'set_chat_mode':
    case 'set_slow_mode':
    default:
      return 'settings'
  }
}
