// The Home feed's rules that don't need a DOM: how many posts arrived above what you
// were reading, when the "new posts" pill shows, and how far to scroll back so rows
// inserted above the screen don't move what you are looking at.

/** Rows per page of the Following feed. */
export const FEED_PAGE_SIZE = 20

/** Scrolled further than this (px), new posts above are out of sight: the pill shows. */
export const PILL_SCROLL_THRESHOLD = 240

/** The parts of a feed row these rules read. */
export interface FeedRow {
  postId: string
  author: { isSelf: boolean }
}

/**
 * The rows that arrived above `previousTopId` (the newest row you had), newest first.
 * None when there was no previous top, or it has gone (deleted, unfollowed): then the
 * list was replaced rather than added to, and nothing is "new". Your own posts don't
 * count: you know about those.
 */
export function arrivedAbove(rows: readonly FeedRow[], previousTopId: string | null): FeedRow[] {
  if (previousTopId === null) return []
  const index = rows.findIndex((row) => row.postId === previousTopId)
  if (index <= 0) return []
  return rows.slice(0, index).filter((row) => !row.author.isSelf)
}

/** The pill shows while posts you haven't seen wait above and the top is out of sight. */
export function showNewPostsPill(unseen: number, scrollY: number): boolean {
  return unseen > 0 && scrollY > PILL_SCROLL_THRESHOLD
}

/** Where a row sat on screen (its top, in viewport px) when last measured. */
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
 * removed above it. 0 when the anchor was taken at the top of the page (`scrollYThen`:
 * new posts should simply show there), when the row is gone, or when it hasn't moved
 * (a sub-pixel change is not a move).
 */
export function anchorCorrection(before: Anchor | null, nowTop: number | null, scrollYThen: number): number {
  if (before === null || nowTop === null || scrollYThen <= 0) return 0
  const delta = nowTop - before.top
  return Math.abs(delta) < 1 ? 0 : delta
}

/** The pill's text: "1 new post", "5 new posts", "20+ new posts" past a page. */
export function newPostsLabel(count: number): string {
  if (count >= FEED_PAGE_SIZE) return `${FEED_PAGE_SIZE}+ new posts`
  return count === 1 ? '1 new post' : `${count} new posts`
}
