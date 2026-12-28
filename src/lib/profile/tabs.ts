// The profile page's content tabs.
import type { ListView } from '../listView'

/** In display order; the first is the default. Each is the page address's `?tab=`. */
export const PROFILE_TABS = ['posts', 'media', 'streaming'] as const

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
