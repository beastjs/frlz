import { describe, expect, test } from 'vitest'
import { canAutoplay, cardAspectRatio, createPlaybackCoordinator, videoCardState } from './inlineVideo'

describe('cardAspectRatio', () => {
  test("is the video's own shape, kept between 4:5 and 2.4:1, and 16:9 when unknown", () => {
    expect(cardAspectRatio(16 / 9)).toBeCloseTo(16 / 9)
    expect(cardAspectRatio(1)).toBe(1)
    expect(cardAspectRatio(9 / 16)).toBe(4 / 5)
    expect(cardAspectRatio(3)).toBe(2.4)
    expect(cardAspectRatio(null)).toBeCloseTo(16 / 9)
    expect(cardAspectRatio(Number.NaN)).toBeCloseTo(16 / 9)
    expect(cardAspectRatio(0)).toBeCloseTo(16 / 9)
  })
})

describe('canAutoplay', () => {
  test('never under reduced motion or when the browser asks to save data', () => {
    expect(canAutoplay({ reducedMotion: false, saveData: false })).toBe(true)
    expect(canAutoplay({ reducedMotion: true, saveData: false })).toBe(false)
    expect(canAutoplay({ reducedMotion: false, saveData: true })).toBe(false)
  })
})

describe('videoCardState', () => {
  test('follows the post status', () => {
    expect(videoCardState('processing')).toBe('processing')
    expect(videoCardState('failed')).toBe('failed')
    expect(videoCardState('published')).toBe('playable')
    expect(videoCardState('removed')).toBe('failed')
  })
})

describe('createPlaybackCoordinator', () => {
  const player = () => {
    const p = { paused: 0, pause() { p.paused++ } }
    return p
  }

  test('only one video plays at a time', () => {
    const coordinator = createPlaybackCoordinator()
    const a = player()
    const b = player()
    coordinator.claim(a)
    expect(a.paused).toBe(0)
    coordinator.claim(b)
    expect(a.paused).toBe(1)
    expect(b.paused).toBe(0)
    // Claiming again is harmless; a released player is forgotten.
    coordinator.claim(b)
    expect(b.paused).toBe(0)
    coordinator.release(b)
    coordinator.claim(a)
    expect(b.paused).toBe(0)
    expect(coordinator.isActive(a)).toBe(true)
  })

  test('pauseAll pauses the one playing and forgets it', () => {
    const coordinator = createPlaybackCoordinator()
    const a = player()
    coordinator.pauseAll()
    coordinator.claim(a)
    coordinator.pauseAll()
    expect(a.paused).toBe(1)
    expect(coordinator.isActive(a)).toBe(false)
    coordinator.pauseAll()
    expect(a.paused).toBe(1)
  })
})
