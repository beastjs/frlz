import { describe, expect, test } from 'vitest'
import { watchPath } from './status'
import {
  deniedCopy,
  LIVE_SESSION_ROUTE,
  phaseNotice,
  sessionMeta,
  TOKEN_REFRESH_EARLY_MS,
  tokenRefreshDelay,
  audienceCount,
  compactCount,
  peakViewersLabel,
  viewerCountSpoken,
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

describe('compactCount (compact number format)', () => {
  test('whole numbers under a thousand, then one decimal at most: 1.2K, 12K, 1.2M', () => {
    expect(compactCount(0)).toBe('0')
    expect(compactCount(7)).toBe('7')
    expect(compactCount(999)).toBe('999')
    expect(compactCount(1000)).toBe('1K')
    expect(compactCount(1240)).toBe('1.2K')
    expect(compactCount(1299)).toBe('1.2K')
    expect(compactCount(12_400)).toBe('12K')
    expect(compactCount(999_999)).toBe('999K')
    expect(compactCount(1_250_000)).toBe('1.2M')
    // Rounded down, so a count never shows more than it is.
    expect(compactCount(1_999)).toBe('1.9K')
    expect(compactCount(-3)).toBe('0')
    expect(compactCount(Number.NaN)).toBe('0')
  })
})

describe('audienceCount', () => {
  test('compact, and 5K+ once the server says the room is over the cap', () => {
    expect(audienceCount(0)).toBe('0')
    expect(audienceCount(1240)).toBe('1.2K')
    expect(audienceCount(5000)).toBe('5K')
    expect(audienceCount(5001)).toBe('5K+')
  })
})

describe('viewerCountSpoken', () => {
  test('the whole number, for screen readers', () => {
    expect(viewerCountSpoken(1)).toBe('1 person watching')
    expect(viewerCountSpoken(0)).toBe('No one watching')
    expect(viewerCountSpoken(1240)).toBe('1,240 people watching')
    expect(viewerCountSpoken(5000)).toBe('5,000 people watching')
    expect(viewerCountSpoken(5001)).toBe('More than 5,000 people watching')
  })
})

describe('peakViewersLabel', () => {
  test('the most at once, or nothing when no one watched', () => {
    expect(peakViewersLabel(0)).toBeNull()
    expect(peakViewersLabel(1)).toBe('Peak 1 viewer')
    expect(peakViewersLabel(1240)).toBe('Peak 1,240 viewers')
    expect(peakViewersLabel(5001)).toBe('Peak 5,000+ viewers')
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
  test('signed playback sets the player theme and all three tokens before the playback ID', async () => {
    const { playerAttributes } = await import('./muxPlayer')
    const attrs = playerAttributes({
      playbackId: 'pb',
      streamType: 'live',
      title: 'T',
      accentColor: null,
      tokens: { playback: 'p', thumbnail: 't', storyboard: 's' },
    })
    expect(attrs).toMatchObject({
      theme: 'super-crush-player-theme', 'no-tooltips': '',
      'playback-token': 'p', 'thumbnail-token': 't', 'storyboard-token': 's', 'stream-type': 'live', autoplay: 'any',
    })
    expect(Object.keys(attrs).at(-1)).toBe('playback-id')
  })

  test('public playback and replays carry no tokens; a replay does not autoplay', async () => {
    const { playerAttributes } = await import('./muxPlayer')
    const attrs = playerAttributes({ playbackId: 'pb', streamType: 'on-demand', title: 'T', accentColor: '#f00', tokens: null })
    expect(attrs).toMatchObject({
      theme: 'super-crush-player-theme',
      'playback-token': null, 'thumbnail-token': null, 'storyboard-token': null, autoplay: null, 'accent-color': '#f00',
    })
  })
})

describe('playerAttributes for an inline video (Task 16)', () => {
  test('loops when asked and never autoplays by attribute (the card plays it when in view)', async () => {
    const { playerAttributes } = await import('./muxPlayer')
    const base = { playbackId: 'pb', streamType: 'on-demand' as const, title: 'T', accentColor: null, tokens: { playback: 'p', thumbnail: 't', storyboard: 's' } }
    expect(playerAttributes({ ...base, loop: true })).toMatchObject({ loop: '', autoplay: null })
    expect(playerAttributes(base).loop).toBeNull()
    expect(Object.keys(playerAttributes({ ...base, loop: true })).at(-1)).toBe('playback-id')
  })

  test('preload is set only when asked (none until the card is in view)', async () => {
    const { playerAttributes } = await import('./muxPlayer')
    const base = { playbackId: 'pb', streamType: 'on-demand' as const, title: 'T', accentColor: null, tokens: null }
    expect(playerAttributes({ ...base, preload: 'none' }).preload).toBe('none')
    expect(playerAttributes({ ...base, preload: 'auto' }).preload).toBe('auto')
    expect(playerAttributes(base).preload).toBeNull()
  })
})

describe('playbackErrorMessage', () => {
  test("a VALIDATION refusal in the server's words, else the code's copy", async () => {
    const { playbackErrorMessage } = await import('./viewer')
    expect(playbackErrorMessage({ data: { code: 'VALIDATION', message: "Private playback isn't set up yet" } })).toBe("Private playback isn't set up yet")
    expect(playbackErrorMessage({ data: { code: 'FORBIDDEN' } })).toBe("You don't have permission to do that.")
  })
})

describe('tokenRetryDelay (M1)', () => {
  test('backs off 5 s, 15 s, 60 s, then every 60 s', async () => {
    const { tokenRetryDelay } = await import('./viewer')
    expect([0, 1, 2, 3, 9].map((attempt) => tokenRetryDelay(attempt, NOW, null))).toEqual([5_000, 15_000, 60_000, 60_000, 60_000])
  })

  test('a refresh keeps trying until the current tokens run out, then stops', async () => {
    const { tokenRetryDelay } = await import('./viewer')
    expect(tokenRetryDelay(3, NOW, NOW + 10 * 60_000)).toBe(60_000)
    expect(tokenRetryDelay(3, NOW, NOW + 20_000)).toBe(20_000)
    expect(tokenRetryDelay(0, NOW, NOW)).toBeNull()
    expect(tokenRetryDelay(0, NOW, NOW - 1)).toBeNull()
  })
})

describe('resumeAfterTokenSwap (I1)', () => {
  test('a replay goes back to where it was, playing only if it was', async () => {
    const { resumeAfterTokenSwap } = await import('./muxPlayer')
    expect(resumeAfterTokenSwap({ currentTime: 754.2, paused: false }, 'on-demand')).toEqual({ seekTo: 754.2, play: true, holdAutoplay: false })
    expect(resumeAfterTokenSwap({ currentTime: 754.2, paused: true }, 'on-demand')).toEqual({ seekTo: 754.2, play: false, holdAutoplay: true })
    expect(resumeAfterTokenSwap({ currentTime: 0, paused: true }, 'on-demand')).toEqual({ seekTo: null, play: false, holdAutoplay: true })
  })

  test('live rejoins the live edge (no seek), playing if it was', async () => {
    const { resumeAfterTokenSwap } = await import('./muxPlayer')
    expect(resumeAfterTokenSwap({ currentTime: 3600, paused: false }, 'live')).toEqual({ seekTo: null, play: true, holdAutoplay: false })
    expect(resumeAfterTokenSwap({ currentTime: 3600, paused: true }, 'live')).toEqual({ seekTo: null, play: false, holdAutoplay: true })
  })
})

describe('isPermanentTokenError (round 2 m2)', () => {
  test('a refusal from the server is final; network and unknown errors are worth retrying', async () => {
    const { isPermanentTokenError } = await import('./viewer')
    for (const code of ['VALIDATION', 'NOT_FOUND', 'FORBIDDEN', 'BANNED', 'UNAUTHENTICATED']) {
      expect(isPermanentTokenError({ data: { code } }), code).toBe(true)
    }
    expect(isPermanentTokenError(new TypeError('Failed to fetch'))).toBe(false)
    expect(isPermanentTokenError(new Error('Server Error'))).toBe(false)
    expect(isPermanentTokenError({ data: { code: 'RATE_LIMITED' } })).toBe(false)
    expect(isPermanentTokenError(undefined)).toBe(false)
  })
})

describe('autoplay across a token swap (round 2 m5)', () => {
  test('a paused player holds autoplay through the swap; a playing one keeps it', async () => {
    const { resumeAfterTokenSwap } = await import('./muxPlayer')
    expect(resumeAfterTokenSwap({ currentTime: 10, paused: true }, 'live')).toMatchObject({ play: false, holdAutoplay: true })
    expect(resumeAfterTokenSwap({ currentTime: 10, paused: false }, 'live')).toMatchObject({ play: true, holdAutoplay: false })
  })

  test('with autoplay held, a live player gets no autoplay attribute', async () => {
    const { playerAttributes } = await import('./muxPlayer')
    const base = { playbackId: 'pb', streamType: 'live' as const, title: 'T', accentColor: null, tokens: null }
    expect(playerAttributes({ ...base, holdAutoplay: true }).autoplay).toBeNull()
    expect(playerAttributes(base).autoplay).toBe('any')
  })
})
