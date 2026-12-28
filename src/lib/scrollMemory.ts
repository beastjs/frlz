// Back and Forward return to where you were on the page. The browser tries too, but only
// once, while the page is usually still loading and too short: it stops partway. This
// remembers each history entry's position and finishes the job as the page grows, a list
// loading more pages included, until it gets there, you scroll yourself, or it takes too long.

/** Once the page is tall enough: how long it must stay the same size before this lets go. */
export const RESTORE_SETTLE_MS = 500
/** The longest it keeps trying. */
export const RESTORE_LIMIT_MS = 8_000

export interface ScrollPage {
  y(): number
  /** The furthest down the page can scroll now. */
  maxY(): number
  jump(y: number): void
  /** Calls `resized` when the page's height changes (and once at the start), `touched` when the person takes over. */
  watch(resized: () => void, touched: () => void): () => void
}

export function createScrollMemory(page: ScrollPage, firstEntry: string) {
  const positions = new Map<string, number>()
  let current = firstEntry
  let stop: (() => void) | null = null

  /** The page scrolled, or is about to be left. Positions on the way back aren't the person's. */
  const scrolled = (): void => {
    if (stop === null) positions.set(current, page.y())
  }

  /** On a new entry (a link was followed). */
  const enter = (entry: string): void => {
    stop?.()
    current = entry
  }

  /** On an entry visited before (Back or Forward). */
  const returnTo = (entry: string): void => {
    enter(entry)
    const target = positions.get(entry) ?? 0
    if (target <= 0) return
    let settled: ReturnType<typeof setTimeout> | undefined
    const finish = () => {
      unwatch()
      clearTimeout(settled)
      clearTimeout(limit)
      stop = null
    }
    const resized = () => {
      const reachable = Math.min(target, page.maxY())
      if (Math.abs(page.y() - reachable) > 1) page.jump(reachable)
      clearTimeout(settled)
      if (reachable === target) settled = setTimeout(finish, RESTORE_SETTLE_MS)
    }
    const limit = setTimeout(finish, RESTORE_LIMIT_MS)
    stop = finish
    const unwatch = page.watch(resized, finish)
  }

  return { scrolled, enter, returnTo }
}

const TAKE_OVER_EVENTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const

/** The document. `jump` is the app's instant scroll (pageScroll.ts#jumpPageTo). */
export function documentScroll(jump: (y: number) => void): ScrollPage {
  return {
    y: () => window.scrollY,
    maxY: () => document.documentElement.scrollHeight - window.innerHeight,
    jump,
    watch: (resized, touched) => {
      const observer = new ResizeObserver(resized)
      observer.observe(document.documentElement)
      observer.observe(document.body)
      for (const type of TAKE_OVER_EVENTS) window.addEventListener(type, touched, { capture: true, passive: true })
      return () => {
        observer.disconnect()
        for (const type of TAKE_OVER_EVENTS) window.removeEventListener(type, touched, { capture: true })
      }
    },
  }
}
