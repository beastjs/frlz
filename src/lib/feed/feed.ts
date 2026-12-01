// The Home feed's rules that don't need a DOM: which posts arrived above what you have
// seen, when the "new posts" pill shows and clears, what to announce, which rows to hold
// back while a scroll is in progress, and how far to scroll back so rows inserted above
// the screen don't move what you are looking at.

/** Rows per page of the Following feed. */
export const FEED_PAGE_SIZE = 20

/**
 * Scrolled less than this (px) you are at the top: new posts appear in front of you and
 * nothing holds your place. Any further and rows arriving above land out of sight, so
 * the anchor holds your place and the pill shows. One threshold for both, so a post can
 * never arrive above you unseen.
 */
export const AT_TOP_TOLERANCE = 1

/** At the very top (iOS overscroll, a negative scrollY, included). */
export function isAtTop(scrollY: number): boolean {
  return scrollY < AT_TOP_TOLERANCE
}

/** The parts of a feed row these rules read. */
export interface FeedRow {
  postId: string
  author: { isSelf: boolean; displayName: string }
}

/**
 * What the pill knows. `seen`: rows you have had in front of you (or that loaded below
 * them). `counted`: the rows above them it is counting. `unseen`: how many it shows.
 */
export interface PillState {
  seen: ReadonlySet<string>
  counted: ReadonlySet<string>
  unseen: number
}

export const EMPTY_PILL: PillState = { seen: new Set(), counted: new Set(), unseen: 0 }

/** Everything in `rows` seen: the pill cleared (at the top, or after tapping it). */
export function pillSeen(rows: readonly FeedRow[]): PillState {
  return { seen: new Set(rows.map((row) => row.postId)), counted: new Set(), unseen: 0 }
}

/**
 * The pill after the rows changed, at `scrollY`, and the rows that newly `arrived` above
 * (for the announcement). New posts are the rows above the first row you have seen; your
 * own posts don't count (you know about those). At the top everything is in front of
 * you, so it clears. It never clears just because rows you saw disappeared (a deleted
 * top row): the rows above the next one you saw are still new; and when none you saw is
 * left, it keeps the count it had.
 */
export function pillAfterRows(state: PillState, rows: readonly FeedRow[], scrollY: number): { state: PillState; arrived: FeedRow[] } {
  if (state.seen.size === 0) return { state: pillSeen(rows), arrived: [] }
  const index = rows.findIndex((row) => state.seen.has(row.postId))
  if (index === -1) {
    // Treat the rows left as seen, except the new ones being counted (else the next update
    // would find them "seen" above nothing and clear the pill).
    const seen = new Set(rows.filter((row) => !state.counted.has(row.postId)).map((row) => row.postId))
    return { state: { seen, counted: state.counted, unseen: state.unseen }, arrived: [] }
  }
  const above = rows.slice(0, index).filter((row) => !row.author.isSelf)
  const arrived = above.filter((row) => !state.counted.has(row.postId))
  if (isAtTop(scrollY)) return { state: pillSeen(rows), arrived }
  return {
    state: {
      seen: new Set(rows.slice(index).map((row) => row.postId)),
      counted: new Set(above.map((row) => row.postId)),
      unseen: above.length,
    },
    arrived,
  }
}

/** The pill after a scroll: reaching the top clears it; nothing else does. */
export function pillAfterScroll(state: PillState, rows: readonly FeedRow[], scrollY: number): PillState {
  if (!isAtTop(scrollY)) return state
  if (state.unseen === 0 && (rows.length === 0 || state.seen.has(rows[0]!.postId))) return state
  return pillSeen(rows)
}

/**
 * What the polite live region says when posts arrive: the pill's text while it shows
 * (`unseen`), else (at the top) who posted. Null when nothing arrived.
 */
export function newPostsAnnouncement(arrived: readonly FeedRow[], unseen: number): string | null {
  if (arrived.length === 0) return null
  if (unseen > 0) return newPostsLabel(unseen)
  return arrived.length === 1 ? `New post from ${arrived[0]!.author.displayName}` : newPostsLabel(arrived.length)
}

/** The pill's text: "1 new post", "5 new posts", "20+ new posts" past a page. */
export function newPostsLabel(count: number): string {
  if (count >= FEED_PAGE_SIZE) return `${FEED_PAGE_SIZE}+ new posts`
  return count === 1 ? '1 new post' : `${count} new posts`
}

/** Whether two lists hold the same rows in the same order (their data aside). */
export function sameRowOrder(a: readonly { postId: string }[], b: readonly { postId: string }[]): boolean {
  return a.length === b.length && a.every((row, index) => row.postId === b[index]!.postId)
}

/**
 * The rows to show while a scroll is in progress (momentum, a smooth scroll, a finger on
 * the screen): correcting the scroll position then would stop it dead, so nothing may
 * move above you. The rows on screen stay, each with its latest data (a removed one as it
 * was), and the next page may join below; rows arriving anywhere else wait for the
 * scroll to settle. `shown` itself when nothing it shows changed.
 */
export function holdRows<T extends { postId: string }>(shown: readonly T[], next: readonly T[]): readonly T[] {
  if (shown.length === 0) return next
  const latest = new Map(next.map((row) => [row.postId, row]))
  let changed = false
  const kept = shown.map((row) => {
    const now = latest.get(row.postId) ?? row
    if (now !== row) changed = true
    return now
  })
  const onScreen = new Set(shown.map((row) => row.postId))
  let last = -1
  for (let index = next.length - 1; index >= 0; index--) {
    if (onScreen.has(next[index]!.postId)) {
      last = index
      break
    }
  }
  const below = last === -1 ? [] : next.slice(last + 1).filter((row) => !onScreen.has(row.postId))
  if (below.length > 0) return [...kept, ...below]
  return changed ? kept : shown
}

/** Where a row sat when measured: its top, in viewport px from `pickAnchor`, in page px once stored. */
export interface Anchor {
  key: string
  top: number
}

/**
 * The row to hold in place: the first whose bottom is below `fromTop` (the sticky
 * header's bottom edge), so the one you are reading. Null when none is (an empty list).
 */
export function pickAnchor(rows: Iterable<{ key: string; top: number; bottom: number }>, fromTop: number): Anchor | null {
  // Stops at the first match, so a lazy iterable measures only the rows above it.
  for (const row of rows) {
    if (row.bottom > fromTop) return { key: row.key, top: row.top }
  }
  return null
}

/**
 * How far to scroll so the anchor row is back where it was, after rows were inserted or
 * removed above it. Tops are page offsets (viewport top + scrollY), so scrolling between
 * the two measurements never counts as a move. 0 when the anchor was taken at the top
 * (`scrollYThen`: new posts should simply show there), when the row is gone, or when it
 * hasn't moved (a sub-pixel change is not a move).
 */
export function anchorCorrection(before: Anchor | null, nowTop: number | null, scrollYThen: number): number {
  if (before === null || nowTop === null || isAtTop(scrollYThen)) return 0
  const delta = nowTop - before.top
  return Math.abs(delta) < 1 ? 0 : delta
}
