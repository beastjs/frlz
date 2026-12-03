// The watch page's presence loop (Task 18). Octane can't use the Presence component's
// React hook, and clients never call the component anyway: this beats our own
// live.heartbeat on start, every HEARTBEAT_INTERVAL_MS and whenever the tab becomes
// visible again, and says live.leave when it stops (best effort: a tab that never says
// so drops out on the server's timeout). useViewerHeartbeat wires it to the page.
import { HEARTBEAT_INTERVAL_MS, isTabToken } from '../../../convex/live/viewerRules'

/** A tab that becomes visible within this long of its last beat doesn't beat again. */
export const VISIBLE_BEAT_GAP_MS = 2_000

export interface Heartbeat {
  /** Beats now and every interval after. A second start does nothing. */
  start(): void
  /** The tab became visible: beat now (unless it just did) and restart the interval. */
  visible(): void
  /** Stops beating and says leave, once. */
  stop(): void
}

export function createHeartbeat(opts: {
  beat: () => Promise<unknown>
  leave: () => Promise<unknown>
  intervalMs?: number
  now?: () => number
}): Heartbeat {
  const intervalMs = opts.intervalMs ?? HEARTBEAT_INTERVAL_MS
  const now = opts.now ?? Date.now
  let running = false
  let lastBeat = Number.NEGATIVE_INFINITY
  let timer: ReturnType<typeof setTimeout> | null = null

  const quietly = (call: () => Promise<unknown>) => {
    try {
      call().catch(() => {})
    } catch {
      // Best effort: the next beat tries again.
    }
  }
  const beatNow = () => {
    if (timer !== null) clearTimeout(timer)
    lastBeat = now()
    quietly(opts.beat)
    timer = setTimeout(beatNow, intervalMs)
  }

  return {
    start() {
      if (running) return
      running = true
      beatNow()
    },
    visible() {
      if (!running || now() - lastBeat < VISIBLE_BEAT_GAP_MS) return
      beatNow()
    },
    stop() {
      if (!running) return
      running = false
      if (timer !== null) clearTimeout(timer)
      timer = null
      quietly(opts.leave)
    },
  }
}

const URL_SAFE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

/** 32 random URL-safe characters (24 random bytes). */
export function newTabToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24))
  let token = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!
    token += URL_SAFE[(n >> 18) & 63]! + URL_SAFE[(n >> 12) & 63]! + URL_SAFE[(n >> 6) & 63]! + URL_SAFE[n & 63]!
  }
  return token
}

const TAB_TOKEN_KEY = 'super-crush:viewer-tab'
let fallbackToken: string | null = null

/**
 * This tab's token, kept in sessionStorage so a reload stays the same viewer (signed out,
 * it is the anonymous viewer's ID). Without storage, one per page load.
 */
export function tabToken(): string {
  try {
    const stored = sessionStorage.getItem(TAB_TOKEN_KEY)
    if (stored !== null && isTabToken(stored)) return stored
    const token = newTabToken()
    sessionStorage.setItem(TAB_TOKEN_KEY, token)
    return token
  } catch {
    fallbackToken ??= newTabToken()
    return fallbackToken
  }
}
