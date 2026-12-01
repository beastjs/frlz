import { describe, expect, test } from 'vitest'
import type { LiveStatus } from '../../../convex/lib/validators'
import type { LivePostInfo } from '../../../convex/posts/types'
import { broadcastDuration, broadcastStatus, closedBeforeLive, CLOSED_BEFORE_LIVE, livePostSummary, prepareDefaults, replayNote, sessionStatusHint, statusAnnouncement, statusPill, type StatusSession } from './status'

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

  test("once the encoder drops before going live, the hint stops saying it's connected", () => {
    const dropped = sessionStatusHint('connecting', { encoderDropped: true })
    expect(dropped).not.toMatch(/OBS is connected/)
    expect(dropped).toMatch(/disconnected/)
    expect(dropped).toMatch(/90 seconds/)
    expect(sessionStatusHint('connecting', { encoderDropped: false })).toMatch(/OBS is connected/)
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
  thumbnailUrl: null,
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
      action: 'Replay',
    })
    expect(livePostSummary('live_announcement', info({ status: 'ended', endedAt: 61_000, replayStatus: 'failed' }), 0)?.action).toBeNull()
  })

  test('a replay post', () => {
    expect(livePostSummary('replay', info({ status: 'ended', endedAt: 61_000, replayStatus: 'ready' }), 0)).toEqual({
      status: 'replay',
      meta: '1 min long',
      action: 'Replay',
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

const session = (over: Partial<StatusSession> = {}): StatusSession => ({
  sessionId: 's1',
  status: 'live',
  encoderDropped: false,
  replayStatus: 'processing',
  endedReason: null,
  ...over,
})

describe('a broadcast closed before it went live', () => {
  const closed = { ...session({ status: 'ended', replayStatus: null, endedReason: 'never_live' }), title: 'Trading', description: 'Q&A', visibility: 'followers' as const }

  test('says why, and is announced when the connecting session closes', () => {
    expect(CLOSED_BEFORE_LIVE).toBe('Your encoder disconnected before you went live, so the broadcast was closed.')
    expect(closedBeforeLive(closed)).toBe(true)
    expect(closedBeforeLive(session({ status: 'ended' }))).toBe(false)
    expect(closedBeforeLive(null)).toBe(false)
    const text = broadcastStatus(null, closed)?.text
    expect(text).toBe(`Broadcast closed. ${CLOSED_BEFORE_LIVE}`)
    const connecting = broadcastStatus(session({ status: 'connecting', encoderDropped: true }), null)
    expect(statusAnnouncement(connecting, broadcastStatus(null, closed))).toBe(text)
  })

  test("the Prepare form starts from the closed broadcast's details", () => {
    expect(prepareDefaults(closed)).toEqual({ title: 'Trading', description: 'Q&A', visibility: 'followers' })
    expect(prepareDefaults({ ...closed, description: null })).toEqual({ title: 'Trading', description: '', visibility: 'followers' })
    // A broadcast that went live doesn't prefill the next one.
    expect(prepareDefaults({ ...closed, endedReason: null })).toBeNull()
    expect(prepareDefaults(null)).toBeNull()
  })
})

describe('broadcastStatus', () => {
  test('the open session, else the last broadcast, else nothing', () => {
    expect(broadcastStatus(session(), null)).toEqual({ sessionId: 's1', open: true, status: 'live', text: 'Broadcast status: Live.' })
    expect(broadcastStatus(session({ status: 'connecting', encoderDropped: true }), null)?.text).toBe(
      'Broadcast status: Connecting. Your encoder disconnected.',
    )
    expect(broadcastStatus(null, session({ status: 'ended' }))?.text).toBe('Broadcast ended. The replay is being prepared.')
    expect(broadcastStatus(null, session({ status: 'ended', replayStatus: 'ready' }))?.text).toBe('Broadcast ended. The replay is ready.')
    expect(broadcastStatus(null, null)).toBeNull()
  })
})

describe('statusAnnouncement', () => {
  const live = broadcastStatus(session(), null)
  const reconnecting = broadcastStatus(session({ status: 'reconnecting' }), null)
  const ended = broadcastStatus(null, session({ status: 'ended' }))
  const replayReady = broadcastStatus(null, session({ status: 'ended', replayStatus: 'ready' }))

  test('silent on first load', () => {
    expect(statusAnnouncement(undefined, live)).toBeNull()
  })

  test("speaks a change to the same broadcast: status, its end, and its replay", () => {
    expect(statusAnnouncement(live, reconnecting)).toBe('Broadcast status: Reconnecting.')
    expect(statusAnnouncement(live, ended)).toBe('Broadcast ended. The replay is being prepared.')
    expect(statusAnnouncement(ended, replayReady)).toBe('Broadcast ended. The replay is ready.')
  })

  test('nothing when nothing changed', () => {
    expect(statusAnnouncement(live, broadcastStatus(session(), null))).toBeNull()
  })

  test("a different broadcast: quiet for one you just prepared or discarded, spoken when the encoder opened it", () => {
    const prepared = broadcastStatus(session({ sessionId: 's2', status: 'waiting' }), null)
    expect(statusAnnouncement(replayReady, prepared)).toBeNull()
    // Discarding s2 shows s1 as the last broadcast again.
    expect(statusAnnouncement(prepared, replayReady)).toBeNull()
    const autoOpened = broadcastStatus(session({ sessionId: 's3', status: 'connecting' }), null)
    expect(statusAnnouncement(replayReady, autoOpened)).toBe('Broadcast status: Connecting.')
    expect(statusAnnouncement(live, null)).toBeNull()
  })
})
