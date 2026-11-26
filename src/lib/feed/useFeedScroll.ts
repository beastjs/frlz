// The Home feed's scroll behaviour, for FollowingFeed.btsx: rows that arrive above the
// screen don't move what you are reading, a scroll in progress is never interrupted,
// and a "new posts" pill (announced politely to screen readers) offers the way up.
import { flushSync, useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'octane'
import { scrollToTop } from '@/lib/motion'
import {
  EMPTY_PILL,
  anchorCorrection,
  holdRows,
  isAtTop,
  newPostsAnnouncement,
  pickAnchor,
  pillAfterRows,
  pillAfterScroll,
  pillSeen,
  sameRowOrder,
  type Anchor,
  type FeedRow,
  type PillState,
} from './feed'

/** Each row of the list carries this attribute, set to its post id. */
export const FEED_ROW_ATTRIBUTE = 'data-feed-row'
/** The sticky page header's height (h-14): rows under it are out of sight. */
const HEADER_HEIGHT = 56
/** No scroll event for this long (and no finger down): the scroll has settled. */
const SETTLE_MS = 150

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

/**
 * Whether the page is scrolling right now: a finger on the screen, or scroll events in
 * the last SETTLE_MS (iOS momentum, a smooth scroll, a wheel). `onSettle` runs when it
 * stops (`scrollend` where the browser has it, else the quiet period).
 */
function useScrollActivity(onSettle: () => void): () => boolean {
  const activity = useRef({ lastScroll: Number.NEGATIVE_INFINITY, touching: false })
  const settle = useEffectEvent(onSettle)
  useEffect(() => {
    const state = activity.current
    let timer: ReturnType<typeof setTimeout> | undefined
    const settleLater = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (!state.touching) settle()
      }, SETTLE_MS)
    }
    const onScroll = () => {
      state.lastScroll = performance.now()
      settleLater()
    }
    const onScrollEnd = () => {
      if (state.touching) return
      clearTimeout(timer)
      state.lastScroll = Number.NEGATIVE_INFINITY
      settle()
    }
    const onTouchStart = () => {
      state.touching = true
    }
    const onTouchEnd = (event: TouchEvent) => {
      if (event.touches.length > 0) return
      state.touching = false
      settleLater()
    }
    const options = { passive: true }
    window.addEventListener('scroll', onScroll, options)
    window.addEventListener('scrollend', onScrollEnd, options)
    window.addEventListener('touchstart', onTouchStart, options)
    window.addEventListener('touchend', onTouchEnd, options)
    window.addEventListener('touchcancel', onTouchEnd, options)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('scrollend', onScrollEnd)
      window.removeEventListener('touchstart', onTouchStart)
      window.removeEventListener('touchend', onTouchEnd)
      window.removeEventListener('touchcancel', onTouchEnd)
    }
  }, [])
  return useCallback(() => {
    const state = activity.current
    return state.touching || performance.now() - state.lastScroll < SETTLE_MS
  }, [])
}

/** The list's rows, measured one at a time as they are asked for. */
function* measuredRows(list: HTMLElement): Generator<{ key: string; top: number; bottom: number }> {
  for (const element of list.querySelectorAll<HTMLElement>(`[${FEED_ROW_ATTRIBUTE}]`)) {
    const rect = element.getBoundingClientRect()
    yield { key: element.getAttribute(FEED_ROW_ATTRIBUTE) ?? '', top: rect.top, bottom: rect.bottom }
  }
}

function rowElement(list: HTMLElement | null, key: string): HTMLElement | null {
  return list?.querySelector<HTMLElement>(`[${FEED_ROW_ATTRIBUTE}="${CSS.escape(key)}"]`) ?? null
}

export interface FeedList<T> {
  /** The rows to render: `rows`, except those held back while a scroll is in progress. */
  rows: readonly T[]
  /** Attach to the list. */
  listRef: { current: HTMLUListElement | null }
  /** Shows every row now (before returning), holding your place. */
  showAll: () => void
}

/**
 * The rows to render, and the anchoring that keeps the row you are reading in place when
 * rows are added or removed above it (a new post, a deletion, a page re-keyed).
 *
 * A change shows in two commits: the first leaves the DOM as it was, and its layout effect
 * measures where the anchor row sits right then (no stale measurement); the second
 * renders the new rows and, before paint, scrolls by however far the anchor moved. Tops
 * are page offsets, so a scroll between the two never counts. While a scroll is in
 * progress, rows that would move things above you wait (`holdRows`) until it settles:
 * scrolling the page then would stop iOS momentum or a smooth scroll dead.
 *
 * The browser's own scroll anchoring is off while the feed is up: Safari doesn't have it,
 * and two mechanisms correcting the same change would scroll twice. At the very top
 * nothing is held, so new posts simply appear.
 */
export function useFeedList<T extends FeedRow>(rows: readonly T[]): FeedList<T> {
  const listRef = useRef<HTMLUListElement | null>(null)
  const [shown, setShown] = useState<readonly T[]>(rows)
  // Where the anchor was just before the rows on screen change; applied after they did.
  const before = useRef<{ anchor: Anchor | null; scrollY: number } | null>(null)

  useEffect(() => {
    const root = document.documentElement
    const previous = root.style.overflowAnchor
    root.style.overflowAnchor = 'none'
    return () => {
      root.style.overflowAnchor = previous
    }
  }, [])

  const show = (next: readonly T[], now: boolean) => {
    if (next === shown) return
    if (!sameRowOrder(next, shown)) {
      const list = listRef.current
      const scrollY = window.scrollY
      const anchor = list === null ? null : pickAnchor(measuredRows(list), HEADER_HEIGHT)
      before.current = { anchor: anchor === null ? null : { key: anchor.key, top: anchor.top + scrollY }, scrollY }
    }
    if (now) flushSync(() => setShown(next))
    else setShown(next)
  }

  const sync = useEffectEvent((now: boolean) => {
    const holding = isScrolling() && !isAtTop(window.scrollY)
    show(holding ? holdRows(shown, rows) : rows, now)
  })
  const isScrolling = useScrollActivity(() => sync(true))

  useLayoutEffect(() => {
    sync(false)
  }, [rows])

  useLayoutEffect(() => {
    const measured = before.current
    before.current = null
    if (measured === null || measured.anchor === null) return
    const element = rowElement(listRef.current, measured.anchor.key)
    const nowTop = element === null ? null : element.getBoundingClientRect().top + window.scrollY
    const correction = anchorCorrection(measured.anchor, nowTop, measured.scrollY)
    if (correction !== 0) window.scrollTo({ top: window.scrollY + correction, behavior: 'instant' })
  }, [shown])

  return { rows: shown, listRef, showAll: () => show(rows, true) }
}

export interface NewPostsPill {
  /** Posts waiting above; the pill shows while this is above 0. */
  unseen: number
  /** For the polite live region: who posted, or the pill's text. */
  announcement: string
  /** The pill's action: shows the new posts, moves focus to the first, scrolls up. */
  jumpToTop: () => void
  /** Where focus goes when the pill hides while focused: the top post, else the list. */
  focusTop: () => void
}

/**
 * The "new posts" pill: how many posts arrived above what you have seen while you were
 * away from the top (`pillAfterRows`). Only reaching the top, or tapping it, clears it;
 * a seen row disappearing doesn't. `feed` is the list from `useFeedList`.
 */
export function useNewPostsPill(rows: readonly FeedRow[], feed: FeedList<unknown>): NewPostsPill {
  const pill = useRef<PillState>(EMPTY_PILL)
  const latestRows = useRef(rows)
  const [unseen, setUnseen] = useState(0)
  const [announcement, setAnnouncement] = useState('')

  const apply = useCallback((next: PillState) => {
    pill.current = next
    setUnseen(next.unseen)
  }, [])

  // A layout effect: it reads scrollY in the same frame the anchoring decided whether to
  // hold your place, so the pill and the anchor always agree (one threshold, isAtTop).
  useLayoutEffect(() => {
    latestRows.current = rows
    const { state, arrived } = pillAfterRows(pill.current, rows, window.scrollY)
    apply(state)
    const text = newPostsAnnouncement(arrived, state.unseen)
    if (text !== null) setAnnouncement(text)
  }, [rows, apply])

  useWindowScroll(() => {
    const next = pillAfterScroll(pill.current, latestRows.current, window.scrollY)
    if (next !== pill.current) apply(next)
  })

  const focusRow = (key: string | undefined) => {
    const list = feed.listRef.current
    const target = (key === undefined ? null : rowElement(list, key)) ?? list
    target?.focus({ preventScroll: true })
  }

  const jumpToTop = () => {
    const firstNew = latestRows.current.find((row) => pill.current.counted.has(row.postId))?.postId
    apply(pillSeen(latestRows.current))
    feed.showAll()
    focusRow(firstNew)
    scrollToTop()
  }

  const focusTop = () => focusRow(latestRows.current[0]?.postId)

  return { unseen, announcement, jumpToTop, focusTop }
}
