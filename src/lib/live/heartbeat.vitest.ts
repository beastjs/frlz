import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { HEARTBEAT_INTERVAL_MS } from '../../../convex/live/viewerRules'
import { createHeartbeat, newTabToken, VISIBLE_BEAT_GAP_MS } from './heartbeat'

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(0)
})

afterEach(() => {
  vi.useRealTimers()
})

function loop() {
  const beat = vi.fn(async () => {})
  const leave = vi.fn(async () => {})
  const heartbeat = createHeartbeat({ beat, leave })
  return { beat, leave, heartbeat }
}

describe('createHeartbeat (the heartbeat schedule)', () => {
  test('beats on start, then every 10 s', () => {
    expect(HEARTBEAT_INTERVAL_MS).toBe(10_000)
    const { beat, heartbeat } = loop()
    heartbeat.start()
    expect(beat).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(9_999)
    expect(beat).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(beat).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(30_000)
    expect(beat).toHaveBeenCalledTimes(5)
    heartbeat.stop()
  })

  test('beats again when the tab becomes visible, and the interval restarts from there', () => {
    const { beat, heartbeat } = loop()
    heartbeat.start()
    vi.advanceTimersByTime(4_000)
    heartbeat.visible()
    expect(beat).toHaveBeenCalledTimes(2)
    // The next regular beat is 10 s after that one, not 6 s.
    vi.advanceTimersByTime(9_999)
    expect(beat).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(1)
    expect(beat).toHaveBeenCalledTimes(3)
    heartbeat.stop()
  })

  test('becoming visible right after a beat doesn’t beat twice', () => {
    const { beat, heartbeat } = loop()
    heartbeat.start()
    vi.advanceTimersByTime(VISIBLE_BEAT_GAP_MS - 1)
    heartbeat.visible()
    expect(beat).toHaveBeenCalledTimes(1)
    heartbeat.stop()
  })

  test('stop says leave once and beats no more', () => {
    const { beat, leave, heartbeat } = loop()
    heartbeat.start()
    heartbeat.stop()
    heartbeat.stop()
    expect(leave).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(60_000)
    heartbeat.visible()
    expect(beat).toHaveBeenCalledTimes(1)
  })

  test('a failing beat or leave is swallowed (best effort) and the loop keeps going', async () => {
    const beat = vi.fn(async () => {
      throw new Error('offline')
    })
    const leave = vi.fn(async () => {
      throw new Error('offline')
    })
    const heartbeat = createHeartbeat({ beat, leave })
    heartbeat.start()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(beat).toHaveBeenCalledTimes(2)
    heartbeat.stop()
    await Promise.resolve()
    expect(leave).toHaveBeenCalledTimes(1)
  })
})

describe('newTabToken', () => {
  test('32 URL-safe characters, different every time', () => {
    const a = newTabToken()
    const b = newTabToken()
    expect(a).toMatch(/^[A-Za-z0-9_-]{32}$/)
    expect(a).not.toBe(b)
  })
})
