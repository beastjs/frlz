// Signed playback on the watch page: tokens from live.getPlaybackToken (which checks access
// again), refreshed TOKEN_REFRESH_EARLY_MS before they run out. They live only in this
// hook's state: never stored, logged or put in a URL by the app. If access is lost, the
// page's reactive getForViewer flips and unmounts the player; the last set simply expires.
import { useEffect, useState } from 'octane'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import type { PlaybackTokens } from '../../../convex/live/types'
import { useAction } from '../convex/hooks'
import { playbackErrorMessage, tokenRefreshDelay } from './viewer'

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
    const fetchTokens = async () => {
      try {
        const value = await getToken({ sessionId })
        if (cancelled) return
        setState({ for: target, value, error: null })
        timer = setTimeout(() => void fetchTokens(), tokenRefreshDelay(value.expiresAt, Date.now()))
      } catch (error) {
        // Keep playing on the last set if a refresh fails; it runs out on its own.
        if (!cancelled) setState((previous) => (previous?.for === target && previous.value !== null ? previous : { for: target, value: null, error: playbackErrorMessage(error) }))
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
