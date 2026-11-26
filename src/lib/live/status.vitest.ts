import { describe, expect, test } from 'vitest'
import type { LiveStatus } from '../../../convex/lib/validators'
import type { LivePostInfo } from '../../../convex/posts/types'
import { broadcastDuration, livePostSummary, replayNote, sessionStatusHint, statusPill } from './status'

const ALL: LiveStatus[] = ['waiting', 'connecting', 'live', 'reconnecting', 'ended', 'failed']

describe('statusPill', () => {
  test('every status has a short label and a tone; only live pulses', () => {
    expect(ALL.map((status) => statusPill(status))).toEqual([
      { label: 'Waiting', tone: 'neutral', pulse: false },
      { label: 'Connecting', tone: 'pending', pulse: false },
      { label: 'Live', tone: 'live', pulse: true },
      { label: 'Reconnecting', tone: 'pending', pulse: false },
      { label: 'Ended', tone: 'neutral', pulse: false },
      { label: 'Failed', tone: 'danger', pulse: false },
    ])
  })

  test('a hint for each state the creator is watching', () => {
    expect(sessionStatusHint('waiting')).toMatch(/Start streaming from OBS/)
    expect(sessionStatusHint('connecting')).toMatch(/OBS is connected/)
    expect(sessionStatusHint('live')).toMatch(/followers/)
    expect(sessionStatusHint('reconnecting')).toMatch(/60 seconds/)
    expect(sessionStatusHint('failed')).not.toBeNull()
    expect(sessionStatusHint('ended')).toBeNull()
  })
})

describe('broadcastDuration', () => {
  test('seconds, minutes, then hours and minutes', () => {
    expect(broadcastDuration(0, 42_000)).toBe('42 sec')
    expect(broadcastDuration(0, 12 * 60_000 + 30_000)).toBe('12 min')
    expect(broadcastDuration(0, 65 * 60_000)).toBe('1 hr 5 min')
    expect(broadcastDuration(0, 2 * 3_600_000)).toBe('2 hr')
  })

  test('null without both ends', () => {
    expect(broadcastDuration(null, 1)).toBeNull()
    expect(broadcastDuration(1, null)).toBeNull()
  })
})

describe('replayNote', () => {
  test('says where the replay is', () => {
    expect(replayNote('processing')).toBe('The replay is being prepared.')
    expect(replayNote('ready')).toBe('The replay is ready.')
    expect(replayNote('failed')).toBe("The replay couldn't be saved.")
    expect(replayNote(null)).toBeNull()
  })
})

const info = (over: Partial<LivePostInfo> = {}): LivePostInfo => ({
  sessionId: 's1' as LivePostInfo['sessionId'],
  title: 'Trading',
  status: 'live',
  startedAt: 1_000,
  endedAt: null,
  replayStatus: 'processing',
  ...over,
})

describe('livePostSummary', () => {
  test('an announcement while live: a live pill and Watch', () => {
    expect(livePostSummary('live_announcement', info(), 1_000 + 22 * 60_000)).toEqual({ status: 'live', meta: 'Started 22 min ago', action: 'Watch' })
    expect(livePostSummary('live_announcement', info(), 1_000 + 20_000)?.meta).toBe('Just started')
    expect(livePostSummary('live_announcement', info({ status: 'reconnecting' }), 0)).toEqual({
      status: 'reconnecting',
      meta: 'Reconnecting…',
      action: 'Watch',
    })
  })

  test('an announcement after the end points at the replay once it is ready', () => {
    expect(livePostSummary('live_announcement', info({ status: 'ended', endedAt: 1_000 + 30 * 60_000 }), 0)).toEqual({
      status: 'ended',
      meta: 'Streamed for 30 min · Replay coming soon',
      action: null,
    })
    expect(livePostSummary('live_announcement', info({ status: 'ended', endedAt: 61_000, replayStatus: 'ready' }), 0)).toEqual({
      status: 'ended',
      meta: 'Streamed for 1 min',
      action: 'Watch replay',
    })
    expect(livePostSummary('live_announcement', info({ status: 'ended', endedAt: 61_000, replayStatus: 'failed' }), 0)?.action).toBeNull()
  })

  test('a replay post', () => {
    expect(livePostSummary('replay', info({ status: 'ended', endedAt: 61_000, replayStatus: 'ready' }), 0)).toEqual({
      status: 'replay',
      meta: '1 min long',
      action: 'Watch replay',
    })
    expect(livePostSummary('replay', info({ status: 'ended', endedAt: 61_000, replayStatus: 'failed' }), 0)).toEqual({
      status: 'replay',
      meta: 'Replay unavailable',
      action: null,
    })
  })

  test('nothing for other posts or a missing broadcast', () => {
    expect(livePostSummary('text', info(), 0)).toBeNull()
    expect(livePostSummary('replay', null, 0)).toBeNull()
    expect(livePostSummary('replay', undefined, 0)).toBeNull()
  })
})
