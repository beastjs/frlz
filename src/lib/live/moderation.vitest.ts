import { describe, expect, test } from 'vitest'
import { ConvexError } from 'convex/values'
import type { ChatMessageView } from '../../../convex/chat/types'
import type { LogEntry } from '../../../convex/moderation/types'
import type { Id } from '../../../convex/_generated/dataModel'
import {
  CHAT_MODE_OPTIONS,
  SLOW_MODE_OPTIONS,
  TIMEOUT_OPTIONS,
  chatSettingsChip,
  chatSettingsSummary,
  countdownText,
  isTimedOut,
  sameTimeout,
  logIcon,
  logLine,
  messageMenu,
  timedOutBanner,
  timedOutSpoken,
  timeoutFailure,
} from './moderation'
import { sendFailure } from './chat'

const message = (extra: Partial<ChatMessageView> = {}): ChatMessageView => ({
  messageId: 'm1' as Id<'live_stream_chat_messages'>,
  userId: 'u1' as Id<'users'>,
  username: 'cee',
  avatarUrl: null,
  content: 'hi',
  createdAt: 0,
  byCreator: false,
  authorIsModerator: false,
  isOwn: false,
  moderatable: true,
  removable: true,
  ...extra,
})

describe('messageMenu', () => {
  test('nothing for anyone who cannot moderate, or a message they may not act on', () => {
    expect(messageMenu({ canModerate: false, state: 'open' }, message({ moderatable: false, removable: false }), false)).toBeNull()
    // A stale flag never shows moderation to someone who can't moderate.
    expect(messageMenu({ canModerate: false, state: 'open' }, message(), false)).toBeNull()
    expect(messageMenu({ canModerate: true, state: 'open' }, message({ moderatable: false, removable: false }), false)).toBeNull()
    // A message still on its way has no menu.
    expect(messageMenu({ canModerate: true, state: 'open' }, message(), true)).toBeNull()
    expect(messageMenu({ canModerate: false, state: 'open' }, message({ isOwn: true }), true)).toBeNull()
  })

  test('your own message: Delete only, whoever you are', () => {
    const own = { own: true, remove: true, timeouts: [], ban: false }
    expect(messageMenu({ canModerate: false, state: 'open' }, message({ isOwn: true, moderatable: false }), false)).toEqual(own)
    expect(messageMenu({ canModerate: true, state: 'open' }, message({ isOwn: true, byCreator: true, moderatable: false }), false)).toEqual(own)
    expect(messageMenu({ canModerate: false, state: 'ended' }, message({ isOwn: true, moderatable: false }), false)).toEqual(own)
  })

  test('remove, the three timeouts and ban while the chat is open', () => {
    expect(messageMenu({ canModerate: true, state: 'open' }, message(), false)).toEqual({ own: false, remove: true, timeouts: [60, 300, 600], ban: true })
  })

  test('no timeouts once the broadcast has ended: remove and ban still work', () => {
    expect(messageMenu({ canModerate: true, state: 'ended' }, message(), false)).toEqual({ own: false, remove: true, timeouts: [], ban: true })
  })

  test('an admin on the creator: remove only', () => {
    expect(messageMenu({ canModerate: true, state: 'open' }, message({ byCreator: true, moderatable: false }), false)).toEqual({
      own: false,
      remove: true,
      timeouts: [],
      ban: false,
    })
  })
})

describe('timed out', () => {
  test('only while the end is still ahead', () => {
    expect(isTimedOut(null, 1000)).toBe(false)
    expect(isTimedOut(1000, 1000)).toBe(false)
    expect(isTimedOut(1001, 1000)).toBe(true)
  })

  test('said once per timeout: the same end, or one within a few seconds, is the same timeout', () => {
    expect(sameTimeout(null, 10_000)).toBe(false)
    expect(sameTimeout(10_000, 10_000)).toBe(true)
    // The refusal's client-time end and the server's own differ by a moment.
    expect(sameTimeout(10_000, 12_000)).toBe(true)
    expect(sameTimeout(10_000, 70_000)).toBe(false)
  })
})

describe('countdown', () => {
  test('seconds under a minute, minutes and seconds above', () => {
    expect(countdownText(0)).toBe('0s')
    expect(countdownText(45)).toBe('45s')
    expect(countdownText(60)).toBe('1m 00s')
    expect(countdownText(299)).toBe('4m 59s')
    expect(countdownText(600)).toBe('10m 00s')
  })

  test('the banner and what is said once', () => {
    expect(timedOutBanner(299)).toBe("You're timed out for 4m 59s")
    expect(timedOutBanner(1)).toBe("You're timed out for 1s")
    expect(timedOutSpoken(300)).toBe("You're timed out for 5 minutes. You can still watch.")
    expect(timedOutSpoken(61)).toBe("You're timed out for 2 minutes. You can still watch.")
    expect(timedOutSpoken(40)).toBe("You're timed out for 40 seconds. You can still watch.")
    expect(timedOutSpoken(1)).toBe("You're timed out for 1 second. You can still watch.")
  })

  test('a timed-out refusal from the server is a timeout with its retryAfter', () => {
    const timedOut = new ConvexError({ code: 'BANNED', message: "You're timed out", retryAfter: 4200 })
    expect(timeoutFailure(timedOut, 1000)).toEqual({ until: 5200 })
    expect(timeoutFailure(new ConvexError({ code: 'BANNED' }), 1000)).toBeNull()
    expect(timeoutFailure(new ConvexError({ code: 'RATE_LIMITED', retryAfter: 10 }), 1000)).toBeNull()
    // sendFailure says it as a timeout, not "can't chat".
    expect(sendFailure(timedOut, 1000)).toEqual({ kind: 'cooldown', cooldown: { until: 5200, reason: 'timeout' } })
  })
})

describe('settings', () => {
  test('options match the server', () => {
    expect(TIMEOUT_OPTIONS.map((o) => o.seconds)).toEqual([60, 300, 600])
    expect(TIMEOUT_OPTIONS.map((o) => o.label)).toEqual(['1 minute', '5 minutes', '10 minutes'])
    expect(SLOW_MODE_OPTIONS.map((o) => o.seconds)).toEqual([0, 5, 10, 30, 60])
    expect(SLOW_MODE_OPTIONS.map((o) => o.label)).toEqual(['Off', '5s', '10s', '30s', '60s'])
    expect(CHAT_MODE_OPTIONS.map((o) => [o.mode, o.label])).toEqual([
      ['open', 'Everyone'],
      ['followers', 'Followers'],
      ['disabled', 'Off'],
    ])
  })

  test('the trigger summary names what is on', () => {
    expect(chatSettingsSummary('open', 0)).toBe('Chat settings')
    expect(chatSettingsSummary('followers', 0)).toBe('Chat settings: followers only')
    expect(chatSettingsSummary('open', 10)).toBe('Chat settings: slow mode 10s')
    expect(chatSettingsSummary('disabled', 30)).toBe('Chat settings: chat off, slow mode 30s')
    expect(chatSettingsChip('open', 0)).toBeNull()
    expect(chatSettingsChip('followers', 10)).toBe('Followers · Slow 10s')
    expect(chatSettingsChip('disabled', 0)).toBe('Chat off')
  })
})

describe('logLine', () => {
  const entry = (extra: Partial<LogEntry>): LogEntry => ({
    logId: 'l1' as Id<'moderation_logs'>,
    action: 'timeout',
    moderator: { userId: 'u1' as Id<'users'>, username: 'bee' },
    target: { userId: 'u2' as Id<'users'>, username: 'cee' },
    targetType: 'live_session',
    detail: null,
    reason: null,
    createdAt: 0,
    ...extra,
  })

  test('says who did what to whom', () => {
    expect(logLine(entry({ detail: { seconds: 300 } }))).toBe('@bee timed out @cee for 5 minutes')
    expect(logLine(entry({ action: 'clear_timeout' }))).toBe("@bee lifted @cee's timeout")
    expect(logLine(entry({ action: 'ban', targetType: 'user' }))).toBe('@bee banned @cee')
    expect(logLine(entry({ action: 'unban' }))).toBe('@bee unbanned @cee')
    expect(logLine(entry({ action: 'remove_chat_message' }))).toBe('@bee removed a message by @cee')
    expect(logLine(entry({ action: 'add_moderator' }))).toBe('@bee made @cee a moderator')
    expect(logLine(entry({ action: 'remove_moderator' }))).toBe("@bee removed @cee's moderator role")
    expect(logLine(entry({ action: 'set_chat_mode', target: null, detail: { chatMode: 'followers' } }))).toBe('@bee set chat to followers only')
    expect(logLine(entry({ action: 'set_chat_mode', target: null, detail: { chatMode: 'disabled' } }))).toBe('@bee turned chat off')
    expect(logLine(entry({ action: 'set_chat_mode', target: null, detail: { chatMode: 'open' } }))).toBe('@bee opened chat to everyone')
    expect(logLine(entry({ action: 'set_slow_mode', target: null, detail: { seconds: 10 } }))).toBe('@bee set slow mode to 10s')
    expect(logLine(entry({ action: 'set_slow_mode', target: null, detail: { seconds: 0 } }))).toBe('@bee turned slow mode off')
    expect(logLine(entry({ action: 'emergency_end', target: { userId: 'u3' as Id<'users'>, username: 'creator' } }))).toBe(
      'An admin ended a broadcast',
    )
  })

  test('staff are never named', () => {
    expect(logLine(entry({ action: 'ban', moderator: { staff: true } }))).toBe('An admin banned @cee')
    expect(logLine(entry({ moderator: { staff: true }, detail: { seconds: 60 } }))).toBe('An admin timed out @cee for 1 minute')
    expect(logLine(entry({ action: 'emergency_end', moderator: { staff: true } }))).toBe('An admin ended a broadcast')
  })

  test('each action has its icon', () => {
    expect(logIcon('emergency_end')).toBe('circle-alert')
    expect(logIcon('ban')).toBe('ban')
    expect(logIcon('unban')).toBe('ban')
    expect(logIcon('timeout')).toBe('volume-x')
    expect(logIcon('clear_timeout')).toBe('volume-x')
    expect(logIcon('remove_chat_message')).toBe('trash')
    expect(logIcon('add_moderator')).toBe('users')
    expect(logIcon('remove_moderator')).toBe('users')
    expect(logIcon('set_chat_mode')).toBe('settings')
    expect(logIcon('set_slow_mode')).toBe('settings')
  })

  test('a deleted account reads as one', () => {
    expect(logLine(entry({ action: 'ban', moderator: { userId: 'u1' as Id<'users'>, username: null } }))).toBe('A deleted account banned @cee')
    expect(logLine(entry({ action: 'ban', target: { userId: 'u2' as Id<'users'>, username: null } }))).toBe('@bee banned a deleted account')
  })
})
