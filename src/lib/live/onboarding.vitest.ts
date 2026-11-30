import { describe, expect, it } from 'vitest'
import type { SessionView } from '../../../convex/live/types'
import { OBS_TEST_BROADCAST, isObsTestBroadcast, obsConnectionStatus } from './onboarding'

const test = { ...OBS_TEST_BROADCAST, status: 'waiting', encoderDropped: false, startedAt: null } as const

describe('creator OBS connection check', () => {
  it('recognizes only private broadcasts with the full test marker', () => {
    expect(isObsTestBroadcast(test)).toBe(true)
    expect(isObsTestBroadcast({ ...test, visibility: 'public' })).toBe(false)
    expect(isObsTestBroadcast({ ...test, description: null })).toBe(false)
    expect(isObsTestBroadcast({ ...test, title: 'My first live stream' })).toBe(false)
  })

  it('waits for encoder ingest and accepts a subscription that first sees the test on air', () => {
    expect(obsConnectionStatus(test)).toBe('waiting')
    for (const status of ['connecting', 'live', 'reconnecting'] as const satisfies SessionView['status'][]) {
      expect(obsConnectionStatus({ ...test, status })).toBe('connected')
    }
  })

  it('reports drops and failed tests, and remembers a completed test that went live', () => {
    expect(obsConnectionStatus({ ...test, status: 'connecting', encoderDropped: true })).toBe('disconnected')
    expect(obsConnectionStatus({ ...test, status: 'failed' })).toBe('disconnected')
    expect(obsConnectionStatus({ ...test, status: 'ended' })).toBe('disconnected')
    expect(obsConnectionStatus({ ...test, status: 'ended', startedAt: 1 })).toBe('connected')
  })
})
