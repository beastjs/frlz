// Live chat on screen (ChatPanel). The server decides who may send and what each viewer
// sees (convex/chat.ts); these decide what the box allows, which notice replaces it,
// how a refusal reads (with its countdown), where your own messages sit while the server
// catches up, and when the list follows new messages. Pure, so it is typechecked and tested.
import type { ChatMessageView, ChatView } from '../../../convex/chat/types'
import { CHAT_MESSAGE_MAX, TIMED_OUT, chatContentLength, chatContentProblem, cleanChatContent, hasVisibleText } from '../../../convex/chat/rules'
import { ERROR_MESSAGES, errorCodeOf, errorMessage } from '../errors'
import type { CounterLevel } from '../posts/composer'

export { CHAT_MESSAGE_MAX, cleanChatContent }

/** The box's count turns to a warning from here. */
export const CHAT_WARN_AT = CHAT_MESSAGE_MAX - 50

/** This close to the end (px) still counts as reading the latest. */
export const STICK_TOLERANCE_PX = 32

export interface ScrollMetrics {
  scrollTop: number
  clientHeight: number
  scrollHeight: number
}

/** Whether the list is scrolled to (about) its end, so new messages should follow. */
export function isAtBottom({ scrollTop, clientHeight, scrollHeight }: ScrollMetrics, tolerance = STICK_TOLERANCE_PX): boolean {
  // +1: zoomed pages leave a fractional scrollTop that never quite reaches the end.
  return scrollHeight - (scrollTop + clientHeight) <= tolerance + 1
}

export interface ChatBoxSummary {
  length: number
  /** Characters left; negative when over. */
  remaining: number
  level: CounterLevel
  /** Why it can't be sent, worth saying; null while it is just empty. */
  problem: string | null
  canSend: boolean
}

/** What the box allows for `text` (`blocked`: cooling down, or chat isn't open to you). */
export function chatBoxSummary(text: string, blocked: boolean): ChatBoxSummary {
  const content = cleanChatContent(text)
  const length = chatContentLength(content)
  // Nothing visible yet (empty, or only blanks) is just not ready: no complaint.
  const visible = hasVisibleText(content)
  const problem = visible ? chatContentProblem(content) : null
  const level: CounterLevel = length > CHAT_MESSAGE_MAX ? 'over' : length >= CHAT_WARN_AT ? 'warn' : 'normal'
  return { length, remaining: CHAT_MESSAGE_MAX - length, level, problem, canSend: !blocked && visible && problem === null }
}

/** What replaces the box, when you can't send at all: the chat ended, you're signed out, it's off, or for followers. */
export type ChatNotice = 'ended' | 'signed_out' | 'disabled' | 'followers'

/** The notice for this chat and viewer, or null when you can send (the server still has the last word). */
export function chatNotice(view: Pick<ChatView, 'state' | 'mode' | 'role' | 'follows'>): ChatNotice | null {
  if (view.state === 'ended') return 'ended'
  if (view.role === 'signed_out') return 'signed_out'
  if (view.mode === 'disabled' && view.role !== 'creator') return 'disabled'
  if (view.mode === 'followers' && view.role === 'viewer' && !view.follows) return 'followers'
  return null
}

/** Why you can't send for a while: slow mode, the token bucket, or a timeout (Task 19). `until` is client time (ms). */
export interface Cooldown {
  until: number
  reason: 'slow' | 'fast' | 'timeout'
}

export type SendFailure = { kind: 'cooldown'; cooldown: Cooldown } | { kind: 'message'; text: string }

/** The server's `retryAfter` (ms) on a RATE_LIMITED error, when there is one. */
export function retryAfterOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('data' in error)) return undefined
  const { data } = error as { data: unknown }
  if (typeof data !== 'object' || data === null || !('retryAfter' in data)) return undefined
  const value = (data as { retryAfter: unknown }).retryAfter
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function serverMessageOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('data' in error)) return undefined
  const { data } = error as { data: unknown }
  if (typeof data !== 'object' || data === null || !('message' in data)) return undefined
  const value = (data as { message: unknown }).message
  return typeof value === 'string' ? value : undefined
}

const CANT_CHAT = "You can't chat in this broadcast."
// The chat-specific refusals chat.send names (convex/chat.ts), said as sentences.
const FORBIDDEN_COPY: Record<string, string> = {
  'Chat has ended': 'Chat has ended.',
  'Chat is turned off': 'Chat is turned off.',
  'Only followers can chat': 'Only followers can chat.',
}

/** How a refused send reads: a countdown for the limits, else one line. `now` is client time. */
export function sendFailure(error: unknown, now: number): SendFailure {
  const code = errorCodeOf(error)
  const message = serverMessageOf(error)
  switch (code) {
    case 'RATE_LIMITED': {
      const retryAfter = retryAfterOf(error)
      if (retryAfter === undefined) return { kind: 'message', text: ERROR_MESSAGES.RATE_LIMITED }
      return { kind: 'cooldown', cooldown: { until: now + retryAfter, reason: message === 'Slow mode is on' ? 'slow' : 'fast' } }
    }
    case 'FORBIDDEN':
      return { kind: 'message', text: (message !== undefined ? FORBIDDEN_COPY[message] : undefined) ?? CANT_CHAT }
    case 'BANNED': {
      // A timeout (not a ban) says so, with how long it has left.
      const retryAfter = retryAfterOf(error)
      if (message === TIMED_OUT && retryAfter !== undefined) return { kind: 'cooldown', cooldown: { until: now + retryAfter, reason: 'timeout' } }
      return { kind: 'message', text: CANT_CHAT }
    }
    case 'NOT_FOUND':
      return { kind: 'message', text: "This broadcast isn't available." }
    case 'VALIDATION':
      return { kind: 'message', text: message ?? ERROR_MESSAGES.VALIDATION }
    default:
      return { kind: 'message', text: errorMessage(code) }
  }
}

/** Whole seconds until `until`, rounded up; 0 once it has passed. */
export function secondsLeft(until: number, now: number): number {
  return Math.max(0, Math.ceil((until - now) / 1000))
}

export function cooldownCopy(reason: Cooldown['reason'], seconds: number): string {
  const wait = seconds === 1 ? '1 second' : `${seconds} seconds`
  if (reason === 'timeout') return `You're timed out. You can send again in ${wait}.`
  return reason === 'slow' ? `Slow mode is on. You can send again in ${wait}.` : `You're sending messages quickly. Try again in ${wait}.`
}

/**
 * A message you sent from this panel: `pending` while on its way (a stand-in view), then
 * `posted` with the server's view. `key` stays the same through both, and through the
 * server's own copy of it, so the row never remounts.
 */
export interface LocalMessage {
  key: string
  status: 'pending' | 'posted'
  message: ChatMessageView
  /** The server's list has included it. */
  seen?: boolean
}

export interface ChatRow {
  key: string
  message: ChatMessageView
  pending: boolean
}

/**
 * The list as shown: the server's messages (oldest first), then yours it hasn't shown yet.
 * A message you sent keeps its local key once the server has it, so its row never
 * remounts. A stand-in still on its way gives way to your own server copy with the same
 * text, sent at or after the stand-in (the list can update a frame before the send
 * resolves): never the same message twice.
 */
export function chatRows(server: readonly ChatMessageView[], mine: readonly LocalMessage[]): ChatRow[] {
  const localKey = new Map<string, string>()
  for (const entry of mine) if (entry.status === 'posted') localKey.set(entry.message.messageId, entry.key)
  const absorbed = new Set<string>()
  for (const entry of mine) {
    if (entry.status !== 'pending') continue
    const copy = server.find(
      (row) =>
        row.isOwn &&
        !localKey.has(row.messageId) &&
        row.content === entry.message.content &&
        row.createdAt >= entry.message.createdAt,
    )
    if (copy === undefined) continue
    localKey.set(copy.messageId, entry.key)
    absorbed.add(entry.key)
  }
  const ids = new Set<string>(server.map((row) => row.messageId))
  const rows: ChatRow[] = server.map((row) => ({ key: localKey.get(row.messageId) ?? row.messageId, message: row, pending: false }))
  for (const entry of mine) {
    if (absorbed.has(entry.key)) continue
    if (entry.status === 'posted' && ids.has(entry.message.messageId)) continue
    // A posted one the server has shown and then dropped (removed, or older than the
    // newest 50) is gone: settleLocal forgets it.
    if (entry.status === 'posted' && entry.seen) continue
    rows.push({ key: entry.key, message: entry.message, pending: entry.status === 'pending' })
  }
  return rows
}

/**
 * Keeps your local messages honest against the server's list: a posted one is marked
 * seen when the server shows it, and forgotten when, having been seen, it is gone.
 * Returns `mine` itself when nothing changed.
 */
export function settleLocal(mine: LocalMessage[], server: readonly ChatMessageView[]): LocalMessage[] {
  const ids = new Set<string>(server.map((row) => row.messageId))
  let changed = false
  const next: LocalMessage[] = []
  for (const entry of mine) {
    if (entry.status !== 'posted') {
      next.push(entry)
      continue
    }
    const present = ids.has(entry.message.messageId)
    if (present && !entry.seen) {
      next.push({ ...entry, seen: true })
      changed = true
    } else if (!present && entry.seen) {
      changed = true
    } else {
      next.push(entry)
    }
  }
  return changed ? next : mine
}

/** Rows in `rows` that weren't in `before` (keys), written by someone else. */
export function arrivedFromOthers(before: readonly string[], rows: readonly ChatRow[]): number {
  const known = new Set(before)
  return rows.filter((row) => !known.has(row.key) && !row.message.isOwn).length
}

/** Where a row sat (px from the top of the list's box) before the list changed. */
export interface RowPosition {
  key: string
  top: number
}

/**
 * How far to scroll so a reader who isn't at the end keeps their place: the first row
 * recorded before the change that is still there moved by this much (rows above it left
 * the newest-50 window, were removed or hidden). 0 when none of them is left.
 */
export function anchorCorrection(recorded: readonly RowPosition[], now: ReadonlyMap<string, number>): number {
  for (const { key, top } of recorded) {
    const current = now.get(key)
    if (current !== undefined) return current - top
  }
  return 0
}

export function newMessagesLabel(count: number): string {
  if (count > 99) return '99+ new messages'
  return count === 1 ? '1 new message' : `${count} new messages`
}

/** The notice's words. */
export const NOTICE_COPY: Record<ChatNotice, { title: string; body: string }> = {
  ended: { title: 'Chat has ended', body: 'The broadcast is over. You can still read what was said.' },
  signed_out: { title: 'Sign in to chat', body: 'You can read along while signed out.' },
  disabled: { title: 'Chat is turned off', body: 'The creator has turned chat off for now.' },
  followers: { title: 'Followers-only chat', body: 'Follow to join in.' },
}
