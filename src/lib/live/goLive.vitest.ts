import { ConvexError } from 'convex/values'
import { describe, expect, test } from 'vitest'
import {
  endFailureCopy,
  isClipboardUnavailable,
  isStreamingNotConfigured,
  MASKED_KEY,
  OBS_SETTINGS,
  pausedNotice,
  prepareArgs,
  prepareFormErrors,
  sessionStatusLabel,
  STREAMING_NOT_CONFIGURED,
  validationMessage,
} from './goLive'

describe('go live helpers', () => {
  test('recognises the "not set up" error and nothing else', () => {
    expect(isStreamingNotConfigured(new ConvexError({ code: 'VALIDATION', message: STREAMING_NOT_CONFIGURED }))).toBe(true)
    expect(isStreamingNotConfigured(new ConvexError({ code: 'VALIDATION', message: 'Something else' }))).toBe(false)
    expect(isStreamingNotConfigured(new ConvexError({ code: 'FORBIDDEN' }))).toBe(false)
    expect(isStreamingNotConfigured(new Error('boom'))).toBe(false)
    expect(isStreamingNotConfigured(null)).toBe(false)
  })

  test('validationMessage reads a VALIDATION message only', () => {
    expect(validationMessage(new ConvexError({ code: 'VALIDATION', message: 'Choose a username' }))).toBe('Choose a username')
    expect(validationMessage(new ConvexError({ code: 'FORBIDDEN', message: 'x' }))).toBeNull()
  })

  test('the mask is fixed-length and holds no key characters', () => {
    expect(MASKED_KEY).toMatch(/^•+$/)
  })

  test('prepare form checks and args', () => {
    expect(prepareFormErrors({ title: '   ', description: '' }).title).toBeDefined()
    expect(prepareFormErrors({ title: 'x'.repeat(101), description: '' }).title).toBeDefined()
    expect(prepareFormErrors({ title: 'Ok', description: 'x'.repeat(1001) }).description).toBeDefined()
    expect(prepareFormErrors({ title: ' Ok ', description: '' })).toEqual({})
    expect(prepareArgs({ title: ' Ok ', description: '  ' })).toEqual({ title: 'Ok' })
    expect(prepareArgs({ title: 'Ok', description: ' Hi ' })).toEqual({ title: 'Ok', description: 'Hi' })
  })

  test('status labels and OBS settings', () => {
    expect(sessionStatusLabel('waiting')).toBe('Waiting for your encoder')
    expect(OBS_SETTINGS.map((s) => s.value)).toEqual(expect.arrayContaining(['30 fps', '2 s']))
  })
})

describe('clipboard and paused channel helpers', () => {
  test('a blocked or missing clipboard gets the "select and copy" advice', () => {
    expect(isClipboardUnavailable(new DOMException('denied', 'NotAllowedError'))).toBe(true)
    // `navigator.clipboard` is undefined over plain HTTP, so calling it is a TypeError.
    expect(isClipboardUnavailable(new TypeError("Cannot read properties of undefined (reading 'writeText')"))).toBe(true)
    expect(isClipboardUnavailable(new Error('boom'))).toBe(false)
    expect(isClipboardUnavailable(null)).toBe(false)
  })

  test('paused channel copy counts down, then says it is taking longer', () => {
    const now = 1_000_000
    expect(pausedNotice({ reopensAt: now + 4.2 * 60_000, now, sessionStatus: null })).toBe(
      'Your channel reopens in about 5 minutes, or prepare a broadcast to reopen it now.',
    )
    expect(pausedNotice({ reopensAt: now + 30_000, now, sessionStatus: null })).toBe(
      'Your channel reopens in about 1 minute, or prepare a broadcast to reopen it now.',
    )
    expect(pausedNotice({ reopensAt: now - 1, now, sessionStatus: null })).toBe(
      'Reopening your channel is taking longer than usual. Prepare a broadcast to try again now.',
    )
    expect(pausedNotice({ reopensAt: now + 60_000, now, sessionStatus: 'waiting' })).toBe(
      'Reopening your channel for this broadcast. If OBS can’t connect yet, wait a moment and try again.',
    )
    expect(pausedNotice({ reopensAt: null, now, sessionStatus: null })).toBeNull()
    expect(pausedNotice({ reopensAt: null, now, sessionStatus: null, held: true })).toBe(
      'An admin ended your last broadcast. Your channel stays closed until you prepare a new broadcast.',
    )
    expect(pausedNotice({ reopensAt: null, now, sessionStatus: 'waiting', held: true })).toBeNull()
    // A failed End leaves the broadcast running: no "reopening" notice beside it.
    for (const status of ['connecting', 'live', 'reconnecting'] as const) {
      expect(pausedNotice({ reopensAt: now + 60_000, now, sessionStatus: status })).toBeNull()
    }
  })

  test('a failed end or discard says so and asks to try again', () => {
    expect(endFailureCopy(new Error('boom'), { waiting: false })).toEqual({ title: "Couldn't end the broadcast", description: 'Try again in a moment.' })
    expect(endFailureCopy(new Error('boom'), { waiting: true })).toEqual({ title: "Couldn't discard the broadcast", description: 'Try again in a moment.' })
    expect(endFailureCopy(new ConvexError({ code: 'VALIDATION', message: STREAMING_NOT_CONFIGURED }), { waiting: false }).title).toBe(`${STREAMING_NOT_CONFIGURED}.`)
  })
})
