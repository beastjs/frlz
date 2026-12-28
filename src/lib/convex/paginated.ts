// A paginated query as an external store for `useSyncExternalStore` (see hooks.ts).
// Each loaded page is its own live subscription keyed by its start cursor; results are
// the pages concatenated in order. Once a later page is loaded, the page before it is
// pinned at its end cursor (`paginationOpts.endCursor`), so rows inserted or deleted
// inside it grow or shrink that page instead of shifting the pages after it. If an end
// cursor moves anyway, every later page is re-keyed from the new cursor, sizes kept.
// A pinned page always covers its whole range, so it can grow until it is too much to read
// at once. The server says so (`pageStatus`), and the page is replaced by two halves.

export interface PageResult<T> {
  page: T[]
  isDone: boolean
  continueCursor: string
  /** Asks to be replaced by two pages meeting at `splitCursor`. `SplitRequired`: rows may be missing until then. */
  pageStatus?: 'SplitRecommended' | 'SplitRequired' | null
  splitCursor?: string | null
}

/** One page's `paginationOpts`: from `cursor`, `numItems` rows, or exactly up to `endCursor` once pinned. */
export interface PageRequest {
  cursor: string | null
  numItems: number
  endCursor: string | null
}

export type PaginatedStatus = 'loading' | 'loadingMore' | 'canLoadMore' | 'exhausted'

export interface PaginatedSnapshot<T> {
  results: T[]
  status: PaginatedStatus
  /** The first failing page's error, cleared when that page answers again. */
  error: Error | null
}

/** Subscribes to one page; returns its stop function. */
export type WatchPage<T> = (
  request: PageRequest,
  onResult: (result: PageResult<T>) => void,
  onError: (error: Error) => void,
) => () => void

// One optional split per requested page. Mandatory splits may recurse, but
// pathological cursor sequences must fail visibly before subscriptions snowball.
const MAX_RANGES_PER_PAGE = 32
interface PageGroup {
  ranges: number
}

interface Page<T> {
  group: PageGroup
  request: PageRequest
  /** Kept across a resubscription (pinning), so rows stay on screen meanwhile. */
  result: PageResult<T> | null
  error: Error | null
  stop: (() => void) | null
  /** Identifies the current subscription: answers from replaced ones are dropped. */
  token: object | null
  /** Replacement ranges. Only complete parent rows may show while they load. */
  halves: [Page<T>, Page<T>] | null
}

function incomplete<T>(page: Page<T>): boolean {
  return !page.result || page.result.pageStatus === 'SplitRequired' ||
    page.halves?.some((half) => half.result?.pageStatus === 'SplitRequired') === true
}

const EMPTY_LOADING = { results: [], status: 'loading', error: null } as const

export class PaginatedQueryStore<T> {
  private listeners = new Set<() => void>()
  private pages: Page<T>[] = []
  /** Sizes of pages (re-keyed, or asked for at the start) still to reload, in order, after the current last page. */
  private queued: number[] = []
  private snapshot: PaginatedSnapshot<T> = EMPTY_LOADING as unknown as PaginatedSnapshot<T>

  constructor(
    private readonly watchPage: WatchPage<T>,
    private readonly initialNumItems: number,
    /** Pages of `initialNumItems` to start with, one after another. */
    private readonly initialPages = 1,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    if (this.listeners.size === 1) {
      this.queued = Array.from({ length: this.initialPages - 1 }, () => this.initialNumItems)
      this.addPage(null, this.initialNumItems)
    }
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0) this.reset()
    }
  }

  getSnapshot = (): PaginatedSnapshot<T> => this.snapshot

  /** Loads `numItems` more after the last page. Ignored unless the status is `canLoadMore`. */
  loadMore = (numItems: number): void => {
    if (this.snapshot.status !== 'canLoadMore' || this.snapshot.error) return
    const last = this.pages[this.pages.length - 1]
    if (last?.result) {
      this.extendAfter(last, last.result.continueCursor, numItems)
      this.publish()
    }
  }

  /** Pin `page` at `cursor` and start the next page there. */
  private extendAfter(page: Page<T>, cursor: string, numItems: number): void {
    this.pin(page, cursor)
    this.addPage(cursor, numItems)
  }

  private addPage(cursor: string | null, numItems: number): void {
    const page = this.newPage({ cursor, numItems, endCursor: null })
    this.pages.push(page)
    this.watch(page)
  }

  private newPage(request: PageRequest, group: PageGroup = { ranges: 1 }): Page<T> {
    return { request, group, result: null, error: null, stop: null, token: null, halves: null }
  }

  /** Ends `page`'s subscription, and its halves'. Whatever they still answer is dropped. */
  private halt(page: Page<T>): void {
    const stop = page.stop
    page.stop = null
    page.token = null
    stop?.()
    for (const half of page.halves ?? []) this.halt(half)
  }

  /** Starts replacing `page` by two halves of the range it covers, if its answer asks for that. */
  private split(page: Page<T>): void {
    const { cursor, numItems } = page.request
    if (page.result === null || !page.result.pageStatus) return
    const { splitCursor, continueCursor, pageStatus } = page.result
    const required = pageStatus === 'SplitRequired'
    if (!required && page.group.ranges > 1) return
    if (!splitCursor || splitCursor === cursor || splitCursor === continueCursor ||
        continueCursor === cursor || page.group.ranges >= MAX_RANGES_PER_PAGE) {
      // Keep watching for a corrected answer. The route boundary also offers a fresh retry.
      if (required) page.error = new Error('Could not load a complete page. Please retry.')
      return
    }
    this.halt(page)
    page.request = { ...page.request, endCursor: continueCursor }
    page.group.ranges++
    // endCursor sets the range. Shrinking numItems too would make sparse ranges
    // continually trigger the server's recommendation threshold.
    page.halves = [
      this.newPage({ cursor, numItems, endCursor: splitCursor }, page.group),
      this.newPage({ cursor: splitCursor, numItems, endCursor: continueCursor }, page.group),
    ]
    for (const half of page.halves) this.watch(half)
  }

  /** One of `halves` answered: once the other has too, they take the place of the page they came from. */
  private onHalfResult(whole: Page<T>, halves: [Page<T>, Page<T>]): void {
    if (halves.some((half) => half.result === null || half.error !== null)) return
    whole.halves = null
    this.pages.splice(this.pages.indexOf(whole), 1, ...halves)
    for (const half of halves) this.split(half)
  }

  private pin(page: Page<T>, endCursor: string): void {
    if (page.request.endCursor === endCursor) return
    page.request = { ...page.request, endCursor }
    this.watch(page)
  }

  /** (Re)subscribes `page` with its current request, replacing any earlier subscription. */
  private watch(page: Page<T>): void {
    this.halt(page)
    const token = {}
    page.token = token
    const current = () => page.token === token
    const stop = this.watchPage(
      page.request,
      (result) => {
        if (current()) this.onPageResult(page, result)
      },
      (error) => {
        if (!current()) return
        page.error = error
        this.publish()
      },
    )
    // Even a synchronous initial answer can replace this watch.
    if (current()) page.stop = stop
    else stop()
  }

  private onPageResult(page: Page<T>, result: PageResult<T>): void {
    page.result = result
    page.error = null
    const whole = this.pages.find(({ halves }) => halves?.includes(page))
    if (whole?.halves) {
      this.onHalfResult(whole, whole.halves)
      this.continueQueue()
      this.publish()
      return
    }
    const index = this.pages.indexOf(page)
    const next = this.pages[index + 1]
    if (next !== undefined && next.request.cursor !== result.continueCursor) {
      // This page's end moved: later pages started from a stale cursor. Reload them
      // from the new one, one after another, each with the size it had.
      const later = this.pages.splice(index + 1)
      for (const stale of later) this.halt(stale)
      // Re-key each original load once, even if it had split into many ranges.
      const sizes = new Map(later.map((stale) => [stale.group, stale.request.numItems]))
      this.queued = [...sizes.values(), ...this.queued]
    }
    this.split(page)
    this.continueQueue()
    this.publish()
  }

  private continueQueue(): void {
    if (!this.queued.length || this.pages.some((p) => incomplete(p) || p.error)) return
    const last = this.pages.at(-1)
    if (!last?.result) return
    if (last.result.isDone) {
      this.queued = []
      return
    }
    this.extendAfter(last, last.result.continueCursor, this.queued.shift()!)
  }

  private reset(): void {
    for (const page of this.pages) this.halt(page)
    this.pages = []
    this.queued = []
    this.snapshot = EMPTY_LOADING as unknown as PaginatedSnapshot<T>
  }

  private publish(): void {
    const results: T[] = []
    let loaded = 0
    for (const page of this.pages) {
      // Never publish a hole, even when the suffix has already answered.
      if (!page.result || incomplete(page)) break
      results.push(...page.result.page)
      loaded++
    }
    const last = this.pages[this.pages.length - 1]
    let status: PaginatedStatus
    if (loaded === 0) status = 'loading'
    else if (loaded < this.pages.length || this.queued.length > 0) status = 'loadingMore'
    else status = last?.result?.isDone ? 'exhausted' : 'canLoadMore'
    const error = this.pages.flatMap((page) => [page, ...(page.halves ?? [])]).find((page) => page.error !== null)?.error ?? null
    this.snapshot = { results, status, error }
    for (const listener of [...this.listeners]) listener()
  }
}
