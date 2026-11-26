import { ConvexError } from 'convex/values'
import { describe, expect, test } from 'vitest'
import {
  isStreamingNotConfigured,
  MASKED_KEY,
  OBS_SETTINGS,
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
