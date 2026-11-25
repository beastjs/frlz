// The Home feed's scroll behaviour, for FollowingFeed.btsx: rows that arrive above the
// screen don't move what you are reading, and a "new posts" pill offers the way up.
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'octane'
import { scrollToTop } from '@/lib/motion'
import { PILL_SCROLL_THRESHOLD, anchorCorrection, arrivedAbove, pickAnchor, showNewPostsPill, type Anchor, type FeedRow } from './feed'

/** Each row of the list carries this attribute, set to its post id. */
export const FEED_ROW_ATTRIBUTE = 'data-feed-row'
/** The sticky page header's height (h-14): rows under it are out of sight. */
const HEADER_HEIGHT = 56

/** Calls `onScroll` at most once a frame while the page scrolls. */
function useWindowScroll(onScroll: () => void): void {
  const handleFrame = useEffectEvent(onScroll)
  useEffect(() => {
    let frame = 0
    const handle = () => {
      if (frame !== 0) return
      frame = requestAnimationFrame(() => {
        frame = 0
        handleFrame()
      })
    }
    window.addEventListener('scroll', handle, { passive: true })
    return () => {
      window.removeEventListener('scroll', handle)
      if (frame !== 0) cancelAnimationFrame(frame)
    }
  }, [])
}

/** The list's rows, measured one at a time as they are asked for. */
function* measuredRows(list: HTMLElement): Generator<{ key: string; top: number; bottom: number }> {
  for (const element of list.querySelectorAll<HTMLElement>(`[${FEED_ROW_ATTRIBUTE}]`)) {
    const rect = element.getBoundingClientRect()
    yield { key: element.getAttribute(FEED_ROW_ATTRIBUTE) ?? '', top: rect.top, bottom: rect.bottom }
  }
}

/**
 * Holds the row you are reading in place when rows are added or removed above it (a
 * new post, a deletion, a page re-keyed). The browser's own scroll anchoring is turned
 * off while the feed is up: it isn't everywhere (Safari), and two mechanisms correcting
 * the same change would scroll twice. At the very top nothing is held, so new posts
 * simply appear. Attach the returned ref to the list.
 */
export function useScrollAnchor(rows: readonly unknown[]): { current: HTMLUListElement | null } {
  const listRef = useRef<HTMLUListElement | null>(null)
  const saved = useRef<{ anchor: Anchor | null; scrollY: number }>({ anchor: null, scrollY: 0 })

  const record = useCallback(() => {
    const list = listRef.current
    saved.current = {
      anchor: list === null ? null : pickAnchor(measuredRows(list), HEADER_HEIGHT),
      scrollY: window.scrollY,
    }
  }, [])

  useEffect(() => {
    const root = document.documentElement
    const previous = root.style.overflowAnchor
    root.style.overflowAnchor = 'none'
    return () => {
      root.style.overflowAnchor = previous
    }
  }, [])

  useWindowScroll(record)

  // After the DOM has the new rows, before paint: put the anchor back, then re-measure.
  useLayoutEffect(() => {
    const { anchor, scrollY } = saved.current
    const list = listRef.current
    const element = anchor === null || list === null ? null : list.querySelector(`[${FEED_ROW_ATTRIBUTE}="${CSS.escape(anchor.key)}"]`)
    const correction = anchorCorrection(anchor, element === null ? null : element.getBoundingClientRect().top, scrollY)
    if (correction !== 0) window.scrollTo({ top: window.scrollY + correction, behavior: 'instant' })
    record()
  }, [rows, record])

  return listRef
}

/**
 * The "new posts" pill: how many posts arrived above while the top was out of sight,
 * and `jumpToTop`, which scrolls up and clears it. Getting back to the top any other
 * way clears it too.
 */
export function useNewPostsPill(rows: readonly FeedRow[]): { unseen: number; jumpToTop: () => void } {
  // The newest row you have had a chance to see: the top row whenever you were at the top.
  const seenTop = useRef<string | null>(null)
  const latestRows = useRef(rows)
  const [unseen, setUnseen] = useState(0)

  const atTop = () => window.scrollY <= PILL_SCROLL_THRESHOLD
  const markSeen = useCallback(() => {
    seenTop.current = latestRows.current[0]?.postId ?? null
    setUnseen(0)
  }, [])

  useEffect(() => {
    latestRows.current = rows
    const arrived = arrivedAbove(rows, seenTop.current).length
    if (showNewPostsPill(arrived, window.scrollY)) setUnseen(arrived)
    else markSeen()
  }, [rows, markSeen])

  useWindowScroll(() => {
    if (atTop() && (unseen > 0 || seenTop.current !== (latestRows.current[0]?.postId ?? null))) markSeen()
  })

  const jumpToTop = useCallback(() => {
    markSeen()
    scrollToTop()
  }, [markSeen])

  return { unseen, jumpToTop }
}
