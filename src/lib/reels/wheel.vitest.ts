import { describe, expect, test } from 'vitest'
import { wheelMove } from './wheel'

describe('wheelMove', () => {
  test('a notch or more moves one reel, the way it turned', () => {
    expect(wheelMove({ from: 2, distance: 100 }, 2)).toBe(1)
    expect(wheelMove({ from: 2, distance: -100 }, 2)).toBe(-1)
    expect(wheelMove({ from: 2, distance: 900 }, 2)).toBe(1)
  })

  test('a nudge, or a turn that went back on itself, moves nothing', () => {
    expect(wheelMove({ from: 2, distance: 39 }, 2)).toBeNull()
    expect(wheelMove({ from: 2, distance: -39 }, 2)).toBeNull()
    expect(wheelMove({ from: 2, distance: 0 }, 2)).toBeNull()
    expect(wheelMove({ from: 2, distance: 40 }, 2)).toBe(1)
  })

  test('nothing more once the turn itself reached another reel', () => {
    expect(wheelMove({ from: 2, distance: 600 }, 3)).toBeNull()
    expect(wheelMove({ from: 2, distance: -600 }, 1)).toBeNull()
  })
})
