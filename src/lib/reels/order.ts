// The order of one visit to Reels. The feed's own order changes as scores refresh; what a
// person has been shown doesn't, so the reel they are watching never moves.
import type { Id } from '../../../convex/_generated/dataModel'
import type { PostView } from '../../../convex/posts/types'
import type { PaginatedStatus } from '../convex/paginated'

/** Ask for the next page with fewer than this many reels left to watch. */
const LOAD_AHEAD = 4
/** Share of a reel that must be on screen for it to be the one in view. */
const ACTIVE_SHARE = 0.6

/** `shown` in its order, with fresher copies swapped in, then the reels not shown yet, each once. */
export function settle(shown: readonly PostView[], incoming: readonly PostView[]): PostView[] {
  const reels = new Map(shown.map((reel) => [reel.postId, reel]))
  // Setting a key that is already there keeps its place.
  for (const reel of incoming) reels.set(reel.postId, reel)
  return [...reels.values()]
}

/** The list once `postId` is gone. The reel in view, if it went, gives way to the next one, or the previous at the end. */
export function without(
  shown: readonly PostView[],
  postId: Id<'posts'>,
  activeId: Id<'posts'> | null,
): { reels: PostView[]; activeId: Id<'posts'> | null } {
  const index = shown.findIndex((reel) => reel.postId === postId)
  const reels = shown.filter((reel) => reel.postId !== postId)
  if (postId !== activeId) return { reels, activeId }
  return { reels, activeId: (reels[index] ?? reels.at(-1))?.postId ?? null }
}

/** Whether to load another page. A page can come back empty with more after it, so ask again after each one. */
export function wantsMore(status: PaginatedStatus, activeIndex: number, count: number): boolean {
  return status === 'canLoadMore' && count - 1 - activeIndex < LOAD_AHEAD
}

export type ReelDistance = 'active' | 'near' | 'far'

/** Only the reel in view and one neighbour each side have a player. */
export function reelDistance(index: number, activeIndex: number): ReelDistance {
  const away = Math.abs(index - activeIndex)
  return away === 0 ? 'active' : away === 1 ? 'near' : 'far'
}

/** Which reel is in view at this scroll position (each is `height` tall), or null between two. */
export function reelAt(scrollTop: number, height: number): number | null {
  if (height <= 0) return null
  const index = Math.round(scrollTop / height)
  const visible = height - Math.abs(scrollTop - index * height)
  return visible >= ACTIVE_SHARE * height ? index : null
}
