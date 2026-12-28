import { describe, expect, test } from 'vitest'
import { mediaTileLabel, videoLength, videoStillUrl } from './mediaTile'

describe('videoLength', () => {
  test('reads like a player clock', () => {
    expect(videoLength(42)).toBe('0:42')
    expect(videoLength(12.5)).toBe('0:13')
    expect(videoLength(59.7)).toBe('1:00')
    expect(videoLength(725)).toBe('12:05')
    expect(videoLength(3725)).toBe('1:02:05')
  })

  test('is absent when the length is not known', () => {
    for (const seconds of [null, 0, -1, Number.NaN]) expect(videoLength(seconds)).toBeNull()
  })
})

test('videoStillUrl uses the thumbnail token, never the playback one', () => {
  const url = videoStillUrl({ playbackId: 'abc', tokens: { playback: 'play', thumbnail: 'thumb', storyboard: 'story' }, expiresAt: 0 })
  expect(url).toBe('https://image.mux.com/abc/thumbnail.webp?token=thumb')
})

test('mediaTileLabel says what the tile is', () => {
  const tile = { type: 'image' as const, processing: false, mediaCount: 1, durationSeconds: null, createdAt: Date.UTC(2026, 11, 3, 12) }
  expect(mediaTileLabel(tile)).toMatch(/^Photo, .*2026/)
  expect(mediaTileLabel({ ...tile, type: 'carousel', mediaCount: 3 })).toMatch(/^3 photos, /)
  expect(mediaTileLabel({ ...tile, type: 'video', durationSeconds: 42 })).toMatch(/^Video, 0:42, /)
  expect(mediaTileLabel({ ...tile, type: 'video', processing: true })).toMatch(/^Video, processing, /)
})
