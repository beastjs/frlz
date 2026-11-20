import { describe, expect, test } from 'vitest'
import { createRouteFocus } from './routeFocus'

describe('createRouteFocus', () => {
  test('the first load never moves focus', () => {
    const focus = createRouteFocus('/explore')
    expect(focus.shown('/explore')).toBe(false)
  })

  test('a user navigation moves focus', () => {
    const focus = createRouteFocus('/explore')
    expect(focus.shown('/live')).toBe(true)
    expect(focus.shown('/live')).toBe(false)
  })

  test('a guard redirect during the first load does not move focus', () => {
    const focus = createRouteFocus('/settings')
    focus.redirecting('/login?next=%2Fsettings')
    focus.settle()
    expect(focus.shown('/login')).toBe(false)
  })

  test('a guard redirect after the first load moves focus', () => {
    const focus = createRouteFocus('/login')
    focus.settle()
    focus.redirecting('/notifications')
    expect(focus.shown('/notifications')).toBe(true)
  })

  test('a redirect following a user navigation moves focus', () => {
    const focus = createRouteFocus('/explore')
    expect(focus.shown('/settings')).toBe(true)
    focus.redirecting('/login?next=%2Fsettings')
    expect(focus.shown('/login')).toBe(true)
  })

  test('a user navigation before the session settles ends the first load', () => {
    const focus = createRouteFocus('/explore')
    expect(focus.shown('/live')).toBe(true)
    focus.redirecting('/login')
    expect(focus.shown('/login')).toBe(true)
  })
})
