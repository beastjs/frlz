// Signed playback on the watch page: tokens from live.getPlaybackToken (which checks access
// again), refreshed TOKEN_REFRESH_EARLY_MS before they run out, and retried on a backoff
// when a fetch fails. They live only in this hook's state: never stored, logged or put in
// a URL by the app. If access is lost, the page's reactive getForViewer flips and unmounts
// the player; the last set simply expires.
import { useEffect, useState } from 'octane'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import type { PlaybackTokens } from '../../../convex/live/types'
import { useAction } from '../convex/hooks'
import { isPermanentTokenError, playbackErrorMessage, tokenRefreshDelay, tokenRetryDelay } from './viewer'

export interface PlaybackTokenState {
  value: PlaybackTokens | null
  /** Why a set couldn't be had (for example "Private playback isn't set up yet"). */
  error: string | null
}

/**
 * Tokens for `sessionId` while `key` is set (the page passes what it is playing, so a
 * switch from the live stream to its replay asks again); nothing while it is null.
 */
export function usePlaybackTokens(sessionId: Id<'live_stream_sessions'>, key: string | null): PlaybackTokenState {
  const getToken = useAction(api.live.getPlaybackToken)
  const [state, setState] = useState<(PlaybackTokenState & { for: string }) | null>(null)

  useEffect(() => {
    if (key === null) return
    const target = `${sessionId}:${key}`
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    // The set this effect last got, and how many tries in a row have failed since.
    let latest: PlaybackTokens | null = null
    let failures = 0
    const fetchTokens = async () => {
      try {
        const value = await getToken({ sessionId })
        if (cancelled) return
        latest = value
        failures = 0
        setState({ for: target, value, error: null })
        timer = setTimeout(() => void fetchTokens(), tokenRefreshDelay(value.expiresAt, Date.now()))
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
        if (wait !== null) timer = setTimeout(() => void fetchTokens(), wait)
      }
    }
    void fetchTokens()
    return () => {
      cancelled = true
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [sessionId, key, getToken])

  const current = key !== null && state?.for === `${sessionId}:${key}` ? state : null
  return { value: current?.value ?? null, error: current?.error ?? null }
}
