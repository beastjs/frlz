// Signed playback (playback is signed-only): tokens from an action that checks access again
// (live.getPlaybackToken on the watch page, posts.getVideoPlayback on a video post's card),
// refreshed TOKEN_REFRESH_EARLY_MS before they run out, and retried on a backoff when a
// fetch fails. They live only in this hook's state: never stored, logged or put in a URL
// by the app. If access is lost, the page's reactive query flips and unmounts the player;
// the last set simply expires.
import { useEffect, useEffectEvent, useState } from 'octane'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import type { PlaybackTokens } from '../../../convex/live/types'
import { useAction } from '../convex/hooks'
import { TOKEN_RETRY_MS, isPermanentTokenError, playbackErrorMessage, tokenRefreshDelay, tokenRetryDelay } from './viewer'

export interface PlaybackTokenState {
  value: PlaybackTokens | null
  /** Why a set couldn't be had (for example "Private playback isn't set up yet"). */
  error: string | null
}

/**
 * Tokens from `fetchTokens` while `target` is set (a key naming what is being played: a
 * new one asks again); nothing while it is null.
 */
export function usePlaybackTokensFor(target: string | null, fetchTokens: () => Promise<PlaybackTokens>, mode: 'playback' | 'thumbnail' = 'playback'): PlaybackTokenState {
  const [state, setState] = useState<(PlaybackTokenState & { for: string }) | null>(null)
  const fetchLatest = useEffectEvent(() => fetchTokens())

  useEffect(() => {
    if (target === null) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    // The set this effect last got, and how many tries in a row have failed since.
    let latest: PlaybackTokens | null = null
    let failures = 0
    const run = async () => {
      try {
        const value = await fetchLatest()
        if (cancelled) return
        latest = value
        failures = 0
        setState({ for: target, value, error: null })
        if (mode === 'thumbnail') return
        timer = setTimeout(() => void run(), tokenRefreshDelay(value.expiresAt, Date.now()))
      } catch (error) {
        if (cancelled) return
        // M1: try again on a backoff (5 s, 15 s, 60 s, then every 60 s). A refresh keeps the
        // current set playing while it lasts and gives up when it runs out; a first fetch
        // shows why it failed and keeps trying. A refusal (no access, nothing to play,
        // private playback not set up) is final: no more tries.
        const now = Date.now()
        const wait = isPermanentTokenError(error) ? null : tokenRetryDelay(failures++, now, latest?.expiresAt ?? null)
        const stillValid = latest !== null && latest.expiresAt > now
        if (!stillValid) setState({ for: target, value: null, error: playbackErrorMessage(error) })
        // A tile without IntersectionObserver can remain enabled forever.
        // One pass through the backoff is enough for a still.
        if (mode === 'thumbnail' && failures > TOKEN_RETRY_MS.length) return
        if (wait !== null) timer = setTimeout(() => void run(), wait)
      }
    }
    void run()
    return () => {
      cancelled = true
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [target, mode])

  // A set kept from an earlier mount of the same target (a video card that unmounted its
  // player far away) is used only while it is still valid; otherwise the fresh fetch decides.
  const current =
    target !== null && state?.for === target && (state.value === null || state.value.expiresAt > Date.now()) ? state : null
  return { value: current?.value ?? null, error: current?.error ?? null }
}

/**
 * Tokens for `sessionId` while `key` is set (the watch page passes what it is playing, so a
 * switch from the live stream to its replay asks again); nothing while it is null.
 */
export function usePlaybackTokens(sessionId: Id<'live_stream_sessions'>, key: string | null): PlaybackTokenState {
  const getToken = useAction(api.live.getPlaybackToken)
  return usePlaybackTokensFor(key === null ? null : `session:${sessionId}:${key}`, () => getToken({ sessionId }))
}

/** Tokens for a video post while `enabled` (its card is near the viewport); nothing before. */
export function useVideoPlaybackTokens(postId: Id<'posts'>, enabled: boolean, mode: 'playback' | 'thumbnail' = 'playback'): PlaybackTokenState {
  const getPlayback = useAction(api.posts.getVideoPlayback)
  return usePlaybackTokensFor(enabled ? `post:${postId}` : null, () => getPlayback({ postId }), mode)
}
