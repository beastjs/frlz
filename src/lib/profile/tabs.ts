// The profile page's content tabs.
import type { ListView } from '../listView'

/** In display order; the first is the default. Each is the page address's `?tab=`. */
export const PROFILE_TABS = ['posts', 'media', 'streaming'] as const
type ProfileTab = (typeof PROFILE_TABS)[number]
const SWIPE_DISTANCE = 48
const WHEEL_REST_MS = 160

/** Only deliberate horizontal swipes change tabs. Stop at either end of the strip. */
export function swipedTab(current: ProfileTab, dx: number, dy: number): ProfileTab | undefined {
  if (Math.abs(dx) < SWIPE_DISTANCE || Math.abs(dx) < 1.5 * Math.abs(dy)) return undefined
  return PROFILE_TABS[PROFILE_TABS.indexOf(current) + (dx < 0 ? 1 : -1)]
}

/** A trackpad flick produces many wheel events, including inertia after the fingers lift.
 * Return null for native scrolling, zero while accumulating or coasting, otherwise the swipe. */
export function createTabWheel() {
  let last = -Infinity
  let distance = 0
  let committed = false
  return (dx: number, dy: number, time: number): number | null => {
    if (time - last > WHEEL_REST_MS) {
      distance = 0
      committed = false
    }
    last = time
    if (dx === 0 || Math.abs(dx) < Math.abs(dy) * 1.5) {
      distance = 0
      return null
    }
    if (committed) return 0
    // Wheel deltas follow the scroll position, opposite the direction of a drag.
    distance -= dx
    if (Math.abs(distance) < SWIPE_DISTANCE) return 0
    committed = true
    return distance
  }
}

/**
 * What the Streaming tab shows, from whether a stream is on air and the past streams' list.
 * It waits for the live answer, so a stream on air never pushes the list down as it
 * arrives, and is empty only with neither.
 */
export function streamingView(live: 'loading' | 'off' | 'on', replays: ListView): 'loading' | 'empty' | 'content' {
  if (live === 'on') return 'content'
  if (live === 'loading' || replays === 'loading') return 'loading'
  return replays === 'empty' ? 'empty' : 'content'
}
