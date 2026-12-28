import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { keyPlace, reelKey } from './keys'

const key = (name: string, extra: Partial<Parameters<typeof reelKey>[0]> = {}) => ({ key: name, defaultPrevented: false, ...extra })

describe('reelKey', () => {
  test('arrows move and Space toggles', () => {
    expect(reelKey(key('ArrowDown'), 'page')).toBe('next')
    expect(reelKey(key('ArrowUp'), 'page')).toBe('previous')
    expect(reelKey(key(' '), 'page')).toBe('toggle')
    expect(reelKey(key('ArrowRight'), 'page')).toBeNull()
  })

  test('Space on a button or link is its own; arrows still move', () => {
    expect(reelKey(key(' '), 'control')).toBeNull()
    expect(reelKey(key('ArrowDown'), 'control')).toBe('next')
    expect(reelKey(key('ArrowUp'), 'control')).toBe('previous')
  })

  test('nothing while someone types, or with the comments or a menu open', () => {
    for (const on of ['text', 'overlay'] as const) {
      for (const name of ['ArrowUp', 'ArrowDown', ' ']) expect(reelKey(key(name), on)).toBeNull()
    }
  })

  test('nothing for a key already handled, or with Cmd, Ctrl or Alt', () => {
    expect(reelKey(key('ArrowDown', { defaultPrevented: true }), 'page')).toBeNull()
    expect(reelKey(key('ArrowDown', { metaKey: true }), 'page')).toBeNull()
    expect(reelKey(key('ArrowUp', { ctrlKey: true }), 'page')).toBeNull()
    expect(reelKey(key(' ', { altKey: true }), 'page')).toBeNull()
  })
})

describe('keyPlace', () => {
  // These tests run without a DOM: an element here is the simple selectors it, or one it is in, matches.
  class FakeElement {
    constructor(
      private readonly within: string[] = [],
      readonly isContentEditable = false,
    ) {}
    closest(selector: string) {
      return selector.split(', ').some((part) => this.within.includes(part)) ? this : null
    }
  }
  const place = (...args: ConstructorParameters<typeof FakeElement>) => keyPlace(new FakeElement(...args) as unknown as EventTarget)
  let overlay: FakeElement | null

  beforeEach(() => {
    overlay = null
    vi.stubGlobal('HTMLElement', FakeElement)
    vi.stubGlobal('document', { querySelector: () => overlay })
  })
  afterEach(() => vi.unstubAllGlobals())

  test('the page, when nothing that takes keys has the focus', () => {
    expect(place()).toBe('page')
    expect(keyPlace(null)).toBe('page')
    expect(keyPlace({} as EventTarget)).toBe('page')
  })

  test('buttons and links, and whatever is inside them', () => {
    for (const control of ['button', 'a[href]', 'summary', '[role="button"]', '[role="menuitem"]']) expect(place([control])).toBe('control')
  })

  test('anything that takes text, even inside a control', () => {
    for (const field of ['input', 'textarea', 'select']) expect(place([field, 'button'])).toBe('text')
    expect(place([], true)).toBe('text')
  })

  test('an open dialog or menu comes first, wherever the focus is', () => {
    overlay = new FakeElement()
    expect(place()).toBe('overlay')
    expect(place(['button'])).toBe('overlay')
    expect(place(['input'])).toBe('overlay')
    expect(keyPlace(null)).toBe('overlay')
  })
})
