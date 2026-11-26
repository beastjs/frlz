import { describe, expect, test } from 'vitest'
import { ConvexError } from 'convex/values'
import type { ChatMessageView } from '../../../convex/chat/types'
import {
  CHAT_MESSAGE_MAX,
  anchorCorrection,
  arrivedFromOthers,
  chatBoxSummary,
  chatNotice,
  chatRows,
  cooldownCopy,
  isAtBottom,
  newMessagesLabel,
  secondsLeft,
  sendFailure,
  settleLocal,
  type LocalMessage,
} from './chat'

const message = (id: string, extra: Partial<ChatMessageView> = {}): ChatMessageView =>
  ({
    messageId: id,
    userId: 'u1',
    username: 'ana',
    avatarUrl: null,
    content: id,
    createdAt: 0,
    byCreator: false,
    isOwn: false,
    ...extra,
  }) as ChatMessageView

const err = (data: { code: string; message?: string; retryAfter?: number }) => new ConvexError(data)

describe('isAtBottom', () => {
  test('within the tolerance of the end counts as the bottom', () => {
    expect(isAtBottom({ scrollTop: 600, clientHeight: 400, scrollHeight: 1000 })).toBe(true)
    expect(isAtBottom({ scrollTop: 570, clientHeight: 400, scrollHeight: 1000 })).toBe(true)
    expect(isAtBottom({ scrollTop: 560, clientHeight: 400, scrollHeight: 1000 })).toBe(false)
  })
  test('a list shorter than its box is always at the bottom', () => {
    expect(isAtBottom({ scrollTop: 0, clientHeight: 400, scrollHeight: 200 })).toBe(true)
  })
  test('fractional scroll positions (zoomed pages) still reach the bottom', () => {
    expect(isAtBottom({ scrollTop: 599.4, clientHeight: 400, scrollHeight: 1000 }, 0)).toBe(true)
  })
})

describe('chatBoxSummary', () => {
  test('empty, or only spaces and control characters, cannot be sent and says nothing', () => {
    expect(chatBoxSummary('', false)).toMatchObject({ length: 0, canSend: false, problem: null })
    expect(chatBoxSummary(' \u0000 \n', false)).toMatchObject({ length: 0, canSend: false, problem: null })
  })
  test('counts characters of the cleaned text, warns near the limit and refuses over it', () => {
    expect(chatBoxSummary('  hi\u0007  ', false)).toMatchObject({ length: 2, remaining: CHAT_MESSAGE_MAX - 2, level: 'normal', canSend: true })
    expect(chatBoxSummary('😀'.repeat(450), false)).toMatchObject({ length: 450, level: 'warn', canSend: true })
    const over = chatBoxSummary('a'.repeat(501), false)
    expect(over).toMatchObject({ length: 501, remaining: -1, level: 'over', canSend: false })
    expect(over.problem).toMatch(/500/)
  })
  test('invisible-only text cannot be sent and says nothing', () => {
    expect(chatBoxSummary('\u2800\u200B\u3164', false)).toMatchObject({ canSend: false, problem: null })
  })
  test('counts what will be stored: a newline flood collapses before counting', () => {
    expect(chatBoxSummary(`a${'\n'.repeat(300)}b`, false)).toMatchObject({ length: 4, canSend: true })
  })
  test('blocked (cooling down, or a notice) cannot send', () => {
    expect(chatBoxSummary('hi', true).canSend).toBe(false)
  })
})

describe('chatNotice', () => {
  const base = { state: 'open', mode: 'open', role: 'viewer', follows: false } as const
  test('open chat has no notice', () => {
    expect(chatNotice(base)).toBeNull()
  })
  test('ended wins over everything', () => {
    expect(chatNotice({ ...base, state: 'ended', role: 'signed_out', mode: 'disabled' })).toBe('ended')
    expect(chatNotice({ ...base, state: 'ended', role: 'creator' })).toBe('ended')
  })
  test('signed out', () => {
    expect(chatNotice({ ...base, role: 'signed_out' })).toBe('signed_out')
  })
  test('disabled for all but the creator', () => {
    expect(chatNotice({ ...base, mode: 'disabled' })).toBe('disabled')
    expect(chatNotice({ ...base, mode: 'disabled', role: 'moderator' })).toBe('disabled')
    expect(chatNotice({ ...base, mode: 'disabled', role: 'creator' })).toBeNull()
  })
  test('followers only: strangers see it, followers, moderators and the creator do not', () => {
    expect(chatNotice({ ...base, mode: 'followers' })).toBe('followers')
    expect(chatNotice({ ...base, mode: 'followers', follows: true })).toBeNull()
    expect(chatNotice({ ...base, mode: 'followers', role: 'moderator' })).toBeNull()
    expect(chatNotice({ ...base, mode: 'followers', role: 'creator' })).toBeNull()
  })
})

describe('sendFailure', () => {
  const now = 1_000_000
  test('the token bucket gives a cooldown', () => {
    expect(sendFailure(err({ code: 'RATE_LIMITED', retryAfter: 1667 }), now)).toEqual({ kind: 'cooldown', cooldown: { until: now + 1667, reason: 'fast' } })
  })
  test('slow mode gives a slow cooldown', () => {
    expect(sendFailure(err({ code: 'RATE_LIMITED', message: 'Slow mode is on', retryAfter: 6000 }), now)).toEqual({
      kind: 'cooldown',
      cooldown: { until: now + 6000, reason: 'slow' },
    })
  })
  test('rate limited without retryAfter is a plain message', () => {
    expect(sendFailure(err({ code: 'RATE_LIMITED' }), now)).toEqual({ kind: 'message', text: expect.stringMatching(/fast/) })
  })
  test('chat state refusals get chat words', () => {
    expect(sendFailure(err({ code: 'FORBIDDEN', message: 'Chat has ended' }), now)).toEqual({ kind: 'message', text: 'Chat has ended.' })
    expect(sendFailure(err({ code: 'FORBIDDEN', message: 'Only followers can chat' }), now)).toEqual({ kind: 'message', text: 'Only followers can chat.' })
    expect(sendFailure(err({ code: 'FORBIDDEN', message: 'Chat is turned off' }), now)).toEqual({ kind: 'message', text: 'Chat is turned off.' })
    expect(sendFailure(err({ code: 'FORBIDDEN' }), now)).toEqual({ kind: 'message', text: "You can't chat in this broadcast." })
    expect(sendFailure(err({ code: 'BANNED' }), now)).toEqual({ kind: 'message', text: "You can't chat in this broadcast." })
    expect(sendFailure(err({ code: 'NOT_FOUND' }), now)).toEqual({ kind: 'message', text: "This broadcast isn't available." })
  })
  test('validation keeps the server message; anything else gets the app copy', () => {
    expect(sendFailure(err({ code: 'VALIDATION', message: 'Messages can be up to 500 characters.' }), now)).toEqual({
      kind: 'message',
      text: 'Messages can be up to 500 characters.',
    })
    expect(sendFailure(err({ code: 'UNAUTHENTICATED' }), now)).toEqual({ kind: 'message', text: 'Sign in to continue.' })
    expect(sendFailure(new Error('offline'), now)).toEqual({ kind: 'message', text: 'Something went wrong. Please try again.' })
  })
})

describe('countdown', () => {
  test('secondsLeft rounds up and stops at 0', () => {
    expect(secondsLeft(10_000, 4_001)).toBe(6)
    expect(secondsLeft(10_000, 4_000)).toBe(6)
    expect(secondsLeft(10_000, 9_999)).toBe(1)
    expect(secondsLeft(10_000, 10_000)).toBe(0)
    expect(secondsLeft(10_000, 12_000)).toBe(0)
  })
  test('copy per reason', () => {
    expect(cooldownCopy('slow', 6)).toBe('Slow mode is on. You can send again in 6 seconds.')
    expect(cooldownCopy('fast', 2)).toBe("You're sending messages quickly. Try again in 2 seconds.")
    expect(cooldownCopy('fast', 1)).toBe("You're sending messages quickly. Try again in 1 second.")
    expect(cooldownCopy('slow', 1)).toBe('Slow mode is on. You can send again in 1 second.')
  })
})

describe('local messages', () => {
  const pending = (key: string, content: string): LocalMessage => ({ key, status: 'pending', message: message(`tmp-${key}`, { content, isOwn: true }) })
  const posted = (key: string, id: string, seen = false): LocalMessage => ({ key, status: 'posted', message: message(id, { isOwn: true }), seen })

  test('server rows, then yours still on their way', () => {
    const rows = chatRows([message('a'), message('b')], [pending('l1', 'hi')])
    expect(rows.map((row) => [row.key, row.pending])).toEqual([
      ['a', false],
      ['b', false],
      ['l1', true],
    ])
  })
  test('a posted message keeps its local key once the server shows it (no remount)', () => {
    const rows = chatRows([message('a'), message('m1')], [posted('l1', 'm1')])
    expect(rows.map((row) => row.key)).toEqual(['a', 'l1'])
  })
  test('a posted message the server has not shown yet stays at the end', () => {
    const rows = chatRows([message('a')], [posted('l1', 'm1')])
    expect(rows.map((row) => [row.key, row.pending])).toEqual([
      ['a', false],
      ['l1', false],
    ])
  })
  test('a pending stand-in gives way to your own server copy (same text, sent since), keeping its key', () => {
    const standIn: LocalMessage = { key: 'l1', status: 'pending', message: message('tmp-l1', { content: 'hi', isOwn: true, createdAt: 1000 }) }
    const rows = chatRows([message('a'), message('m1', { content: 'hi', isOwn: true, createdAt: 1005 })], [standIn])
    expect(rows.map((row) => [row.key, row.pending, row.message.messageId])).toEqual([
      ['a', false, 'a'],
      ['l1', false, 'm1'],
    ])
  })
  test('an older own message with the same text is not mistaken for it', () => {
    const standIn: LocalMessage = { key: 'l2', status: 'pending', message: message('tmp-l2', { content: 'hi', isOwn: true, createdAt: 2000 }) }
    const rows = chatRows([message('m1', { content: 'hi', isOwn: true, createdAt: 1500 })], [standIn])
    expect(rows.map((row) => row.key)).toEqual(['m1', 'l2'])
  })
  test('someone else saying the same thing is not yours', () => {
    const standIn: LocalMessage = { key: 'l3', status: 'pending', message: message('tmp-l3', { content: 'hi', isOwn: true, createdAt: 1000 }) }
    const rows = chatRows([message('m9', { content: 'hi', isOwn: false, createdAt: 1001 })], [standIn])
    expect(rows.map((row) => row.key)).toEqual(['m9', 'l3'])
  })
  test('one server copy absorbs one stand-in; a posted one keeps its own', () => {
    const mine: LocalMessage[] = [
      { key: 'l1', status: 'posted', message: message('m1', { content: 'hi', isOwn: true, createdAt: 1000 }) },
      { key: 'l2', status: 'pending', message: message('tmp-l2', { content: 'hi', isOwn: true, createdAt: 1000 }) },
    ]
    const rows = chatRows([message('m1', { content: 'hi', isOwn: true, createdAt: 1001 })], mine)
    expect(rows.map((row) => [row.key, row.pending])).toEqual([
      ['l1', false],
      ['l2', true],
    ])
  })
  test('settleLocal marks seen, then forgets one that left the server list', () => {
    const mine = [posted('l1', 'm1'), pending('l2', 'x')]
    const seen = settleLocal(mine, [message('m1')])
    expect(seen[0]).toMatchObject({ seen: true })
    expect(settleLocal(seen, [message('m1')])).toBe(seen)
    const gone = settleLocal(seen, [message('other')])
    expect(gone.map((entry) => entry.key)).toEqual(['l2'])
  })
})

describe('jump to latest', () => {
  test('counts rows that arrived from other people', () => {
    const before = ['a', 'b']
    const rows = chatRows([message('a'), message('b'), message('c'), message('d', { isOwn: true })], [])
    expect(arrivedFromOthers(before, rows)).toBe(1)
  })
  test('labels', () => {
    expect(newMessagesLabel(1)).toBe('1 new message')
    expect(newMessagesLabel(7)).toBe('7 new messages')
    expect(newMessagesLabel(120)).toBe('99+ new messages')
  })
})

describe('anchorCorrection', () => {
  test('moves by however far the first recorded row still on screen moved', () => {
    const recorded = [
      { key: 'a', top: -10 },
      { key: 'b', top: 30 },
    ]
    // Rows above left: b moved up by 120 px.
    expect(anchorCorrection(recorded, new Map([['b', -90]]))).toBe(-120)
    expect(anchorCorrection(recorded, new Map([['a', -10], ['b', 30]]))).toBe(0)
  })
  test('nothing recorded still there: no correction', () => {
    expect(anchorCorrection([{ key: 'a', top: 0 }], new Map())).toBe(0)
    expect(anchorCorrection([], new Map([['a', 5]]))).toBe(0)
  })
})
