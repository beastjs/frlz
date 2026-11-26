import { describe, expect, test } from 'vitest'
import { watchPath } from './status'
import {
  deniedCopy,
  LIVE_SESSION_ROUTE,
  phaseNotice,
  sessionMeta,
  TOKEN_REFRESH_EARLY_MS,
  tokenRefreshDelay,
  viewerCountLabel,
  viewerTitle,
} from './viewer'

const NOW = Date.parse('2026-11-26T12:00:00.000Z')

describe('watchPath', () => {
  test('live and replay posts point Watch at the session page', () => {
    expect(watchPath('abc123')).toBe('/live/abc123')
    expect(LIVE_SESSION_ROUTE).toBe('/live/:sessionId')
  })
})

describe('tokenRefreshDelay', () => {
  test('asks for a fresh set a few minutes before the tokens run out', () => {
    expect(tokenRefreshDelay(NOW + 3600_000, NOW)).toBe(3600_000 - TOKEN_REFRESH_EARLY_MS)
  })

  test('at once when they are about to run out or already have', () => {
    expect(tokenRefreshDelay(NOW + 1000, NOW)).toBe(0)
    expect(tokenRefreshDelay(NOW - 1000, NOW)).toBe(0)
  })
})

describe('phaseNotice', () => {
  test('explains the states with nothing to play', () => {
    expect(phaseNotice('upcoming')).toMatchObject({ title: 'Starting soon' })
    expect(phaseNotice('replay_processing')).toMatchObject({ title: 'The replay is being prepared' })
    expect(phaseNotice('replay_unavailable')).toMatchObject({ title: 'Replay unavailable' })
  })

  test('nothing while there is something to play', () => {
    expect(phaseNotice('live')).toBeNull()
    expect(phaseNotice('replay')).toBeNull()
  })
})

describe('deniedCopy', () => {
  test('followers only asks for a follow; a ban says so plainly', () => {
    expect(deniedCopy('followers_only', 'ana')).toEqual({
      title: 'For followers of @ana',
      body: 'Follow @ana to watch their broadcasts.',
      icon: 'lock',
    })
    expect(deniedCopy('banned', 'ana')).toEqual({
      title: "You can't watch this broadcast",
      body: '@ana has removed you from their streams.',
      icon: 'ban',
    })
  })
})

describe('viewerCountLabel', () => {
  test('a count once there is one, else nothing (until viewer counts arrive)', () => {
    expect(viewerCountLabel(0)).toBeNull()
    expect(viewerCountLabel(1)).toBe('1 watching')
    expect(viewerCountLabel(1240)).toBe('1,240 watching')
  })
})

describe('sessionMeta', () => {
  test('when it started while on air, how long it ran once over', () => {
    expect(sessionMeta({ status: 'live', startedAt: NOW - 22 * 60_000, endedAt: null }, NOW)).toBe('Started 22 min ago')
    expect(sessionMeta({ status: 'live', startedAt: NOW - 10_000, endedAt: null }, NOW)).toBe('Just started')
    expect(sessionMeta({ status: 'reconnecting', startedAt: NOW - 60_000, endedAt: null }, NOW)).toBe('Reconnecting…')
    expect(sessionMeta({ status: 'ended', startedAt: NOW - 3600_000, endedAt: NOW - 600_000 }, NOW)).toBe('Streamed for 50 min')
    expect(sessionMeta({ status: 'waiting', startedAt: null, endedAt: null }, NOW)).toBe('Not live yet')
  })
})

describe('viewerTitle', () => {
  test('the tab names the broadcast and who is streaming it', () => {
    expect(viewerTitle('Trading live', 'Ana')).toBe('Trading live · Ana')
  })
})

describe('playerAttributes', () => {
  test('signed playback carries all three tokens, set before the playback ID', async () => {
    const { playerAttributes } = await import('./muxPlayer')
    const attrs = playerAttributes({
      playbackId: 'pb',
      streamType: 'live',
      title: 'T',
      accentColor: null,
      tokens: { playback: 'p', thumbnail: 't', storyboard: 's' },
    })
    expect(attrs).toMatchObject({ 'playback-token': 'p', 'thumbnail-token': 't', 'storyboard-token': 's', 'stream-type': 'live', autoplay: 'any' })
    expect(Object.keys(attrs).at(-1)).toBe('playback-id')
  })

  test('public playback and replays carry no tokens; a replay does not autoplay', async () => {
    const { playerAttributes } = await import('./muxPlayer')
    const attrs = playerAttributes({ playbackId: 'pb', streamType: 'on-demand', title: 'T', accentColor: '#f00', tokens: null })
    expect(attrs).toMatchObject({ 'playback-token': null, 'thumbnail-token': null, 'storyboard-token': null, autoplay: null, 'accent-color': '#f00' })
  })
})

describe('playbackErrorMessage', () => {
  test("a VALIDATION refusal in the server's words, else the code's copy", async () => {
    const { playbackErrorMessage } = await import('./viewer')
    expect(playbackErrorMessage({ data: { code: 'VALIDATION', message: "Private playback isn't set up yet" } })).toBe("Private playback isn't set up yet")
    expect(playbackErrorMessage({ data: { code: 'FORBIDDEN' } })).toBe("You don't have permission to do that.")
  })
})
