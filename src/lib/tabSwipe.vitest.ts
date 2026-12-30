import { describe, expect, test } from 'vitest'
import { adjacentTab, createTouchTabGesture } from './tabSwipe'

const tabs = ['a', 'b', 'c'] as const
const point = (clientX: number, clientY: number, identifier = 7) => ({ clientX, clientY, identifier })

describe('horizontal tab swipes', () => {
  test('moves one adjacent tab and stops at either end', () => {
    expect(adjacentTab(tabs, 'a', -180, 0)).toBe('b')
    expect(adjacentTab(tabs, 'c', 180, 0)).toBe('b')
    expect(adjacentTab(tabs, 'a', 100, 0)).toBeUndefined()
    expect(adjacentTab(tabs, 'c', -100, 0)).toBeUndefined()
  })
  test('ignores taps, short and diagonal gestures', () => {
    expect(adjacentTab(tabs, 'b', 0, 0)).toBeUndefined()
    expect(adjacentTab(tabs, 'b', 47, 0)).toBeUndefined()
    expect(adjacentTab(tabs, 'b', 75, 55)).toBeUndefined()
    expect(adjacentTab(tabs, 'b', -30, 200)).toBeUndefined()
  })
  test('locks vertical scrolling even if the finger later turns horizontally', () => {
    const swipe = createTouchTabGesture()
    swipe.start(point(150, 150))
    expect(swipe.move(point(145, 200))).toBe(false)
    expect(swipe.move(point(45, 200))).toBe(false)
    expect(swipe.end(point(45, 200))).toBeNull()
  })
  test('recognizes a horizontal gesture without treating subsequent vertical drift as scrolling', () => {
    const swipe = createTouchTabGesture()
    swipe.start(point(200, 150))
    expect(swipe.move(point(190, 151))).toBe(false)
    expect(swipe.move(point(170, 152))).toBe(true)
    expect(swipe.move(point(100, 165))).toBe(true)
    expect(swipe.end(point(75, 165))).toEqual({ dx: -125, dy: 15 })
    expect(swipe.end(point(50, 165))).toBeNull()
  })
  test('cancels multi-touch, replaced touch, and touch cancellation', () => {
    const swipe = createTouchTabGesture()
    swipe.start(point(200, 150))
    expect(swipe.move(null)).toBe(false)
    expect(swipe.end(point(50, 150))).toBeNull()
    swipe.start(point(200, 150))
    expect(swipe.move(point(150, 150, 8))).toBe(false)
    expect(swipe.end(point(50, 150))).toBeNull()
    swipe.start(point(200, 150))
    swipe.start(null)
    expect(swipe.end(point(50, 150))).toBeNull()
  })
})
