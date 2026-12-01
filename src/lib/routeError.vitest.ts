import { ConvexError } from 'convex/values'
import { describe, expect, test } from 'vitest'
import { ERROR_MESSAGES, GENERIC_ERROR_MESSAGE } from './errors'
import { routeErrorMessage } from './routeError'

describe('routeErrorMessage', () => {
  test('uses the friendly copy for a Convex error code', () => {
    expect(routeErrorMessage(new ConvexError({ code: 'FORBIDDEN' }))).toBe(ERROR_MESSAGES.FORBIDDEN)
  })

  test('falls back to the generic message for anything else', () => {
    expect(routeErrorMessage(new Error('[CONVEX Q(users:me)] Server Error'))).toBe(GENERIC_ERROR_MESSAGE)
    expect(routeErrorMessage(undefined)).toBe(GENERIC_ERROR_MESSAGE)
  })
})
