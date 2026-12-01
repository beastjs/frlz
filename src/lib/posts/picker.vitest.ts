import { describe, expect, test } from 'vitest'
import { PRESS_RELEASE_GRACE_MS, ignoredClose, pickerFocus, radioIndexAfterKey } from './picker'

describe('pickerFocus', () => {
  test('a hover preview never moves focus, in or out', () => {
    expect(pickerFocus('hover')).toEqual({ initial: false, final: false })
  })

  test('the smiley button and a long press focus the picker and give focus back', () => {
    expect(pickerFocus('trigger')).toEqual({ initial: true, final: true })
    expect(pickerFocus('press')).toEqual({ initial: true, final: true })
  })
})

describe('ignoredClose', () => {
  const opened = { by: 'press' as const, at: 1000, releaseSeen: false }

  test('ignores only the finger release that ends a long press', () => {
    expect(ignoredClose(opened, 'outside-press', 1000 + PRESS_RELEASE_GRACE_MS - 1)).toBe(true)
  })

  test('picking, Escape, or a later outside tap close it', () => {
    expect(ignoredClose(opened, 'item-press', 1100)).toBe(false)
    expect(ignoredClose(opened, 'escape-key', 1100)).toBe(false)
    expect(ignoredClose(opened, undefined, 1100)).toBe(false)
    expect(ignoredClose(opened, 'outside-press', 1000 + PRESS_RELEASE_GRACE_MS + 1)).toBe(false)
    expect(ignoredClose({ ...opened, releaseSeen: true }, 'outside-press', 1100)).toBe(false)
  })

  test('nothing is ignored for a hover or button open', () => {
    expect(ignoredClose({ ...opened, by: 'hover' }, 'outside-press', 1100)).toBe(false)
    expect(ignoredClose({ ...opened, by: 'trigger' }, 'outside-press', 1100)).toBe(false)
  })
})

describe('radioIndexAfterKey', () => {
  test('arrows move and wrap, Home and End jump', () => {
    expect(radioIndexAfterKey('ArrowRight', 0, 6)).toBe(1)
    expect(radioIndexAfterKey('ArrowDown', 5, 6)).toBe(0)
    expect(radioIndexAfterKey('ArrowLeft', 0, 6)).toBe(5)
    expect(radioIndexAfterKey('ArrowUp', 3, 6)).toBe(2)
    expect(radioIndexAfterKey('Home', 4, 6)).toBe(0)
    expect(radioIndexAfterKey('End', 1, 6)).toBe(5)
  })

  test('other keys are not ours', () => {
    expect(radioIndexAfterKey('Enter', 2, 6)).toBeNull()
    expect(radioIndexAfterKey('a', 2, 6)).toBeNull()
  })
})
