import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createScrollMemory, RESTORE_LIMIT_MS, RESTORE_SETTLE_MS } from './scrollMemory'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

/** A page whose height the test sets, as a browser would clamp it. */
function fakePage() {
  let y = 0
  let max = 1000
  let watcher: { resized: () => void; touched: () => void } | null = null
  const page = {
    y: () => y,
    maxY: () => max,
    jump: (to: number) => {
      y = Math.min(to, max)
      memory.scrolled()
    },
    watch: (resized: () => void, touched: () => void) => {
      watcher = { resized, touched }
      return () => void (watcher = null)
    },
  }
  const memory = createScrollMemory(page, 'first')
  return {
    memory,
    y: page.y,
    scrollTo: page.jump,
    /** The page's content changed to allow scrolling down to `to`. */
    grow: (to: number) => {
      max = to
      page.jump(y)
      watcher?.resized()
    },
    touch: () => watcher?.touched(),
    watching: () => watcher !== null,
  }
}

/** Scrolled to 700 on `first`, then on a short page `post`. */
function leftAt700() {
  const page = fakePage()
  page.scrollTo(700)
  page.memory.enter('post')
  page.grow(300)
  page.scrollTo(0)
  return page
}

describe('scroll memory', () => {
  test('returns to the exact place, however many steps the page takes to load', () => {
    const page = leftAt700()
    page.memory.returnTo('first')
    page.grow(100)
    expect(page.y()).toBe(100)
    page.grow(450)
    expect(page.y()).toBe(450)
    page.grow(2000)
    expect(page.y()).toBe(700)
    vi.advanceTimersByTime(RESTORE_SETTLE_MS)
    expect(page.watching()).toBe(false)
  })

  test('scrolling yourself while it loads takes over', () => {
    const page = leftAt700()
    page.memory.returnTo('first')
    page.grow(400)
    page.touch()
    page.scrollTo(50)
    page.grow(2000)
    expect(page.y()).toBe(50)
  })

  test('the half-way positions are never remembered as yours', () => {
    const page = leftAt700()
    page.memory.returnTo('first')
    page.grow(200)
    page.memory.enter('other')
    page.memory.returnTo('first')
    page.grow(2000)
    expect(page.y()).toBe(700)
  })

  test('going somewhere else stops it', () => {
    const page = leftAt700()
    page.memory.returnTo('first')
    page.grow(200)
    page.memory.enter('other')
    page.scrollTo(0)
    page.grow(2000)
    expect(page.y()).toBe(0)
    expect(page.watching()).toBe(false)
  })

  test('a page that never gets that tall again is let go', () => {
    const page = leftAt700()
    page.memory.returnTo('first')
    page.grow(400)
    vi.advanceTimersByTime(RESTORE_LIMIT_MS)
    expect(page.watching()).toBe(false)
  })

  test('an unknown page, or one left at the top, is left to the browser', () => {
    const page = fakePage()
    page.memory.enter('second')
    page.memory.returnTo('first')
    expect(page.watching()).toBe(false)
    page.memory.returnTo('from-before-a-reload')
    expect(page.watching()).toBe(false)
  })
})
