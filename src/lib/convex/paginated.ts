// A paginated query as an external store for `useSyncExternalStore` (see hooks.ts).
// Each loaded page is its own live subscription keyed by its start cursor; results are
// the pages concatenated in order. Once a later page is loaded, the page before it is
// pinned at its end cursor (`paginationOpts.endCursor`), so rows inserted or deleted
// inside it grow or shrink that page instead of shifting the pages after it. If an end
// cursor moves anyway, every later page is re-keyed from the new cursor, sizes kept.

export interface PageResult<T> {
  page: T[]
  isDone: boolean
  continueCursor: string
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

interface Page<T> {
  request: PageRequest
  /** Kept across a resubscription (pinning), so rows stay on screen meanwhile. */
  result: PageResult<T> | null
  error: Error | null
  stop: () => void
  /** Identifies the current subscription: answers from replaced ones are dropped. */
  token: object | null
}

const EMPTY_LOADING = { results: [], status: 'loading', error: null } as const

export class PaginatedQueryStore<T> {
  private listeners = new Set<() => void>()
  private pages: Page<T>[] = []
  /** Sizes of re-keyed pages still to reload, in order, after the current last page. */
  private queued: number[] = []
  private snapshot: PaginatedSnapshot<T> = EMPTY_LOADING as unknown as PaginatedSnapshot<T>

  constructor(
    private readonly watchPage: WatchPage<T>,
    private readonly initialNumItems: number,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    if (this.listeners.size === 1) this.addPage(null, this.initialNumItems)
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0) this.reset()
    }
  }

  getSnapshot = (): PaginatedSnapshot<T> => this.snapshot

  /** Loads `numItems` more after the last page. Ignored unless the status is `canLoadMore`. */
  loadMore = (numItems: number): void => {
    if (this.snapshot.status !== 'canLoadMore') return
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
    const page: Page<T> = {
      request: { cursor, numItems, endCursor: null },
      result: null,
      error: null,
      stop: () => {},
      token: null,
    }
    this.pages.push(page)
    this.watch(page)
  }

  private pin(page: Page<T>, endCursor: string): void {
    if (page.request.endCursor === endCursor) return
    page.request = { ...page.request, endCursor }
    this.watch(page)
  }

  /** (Re)subscribes `page` with its current request, replacing any earlier subscription. */
  private watch(page: Page<T>): void {
    page.stop()
    const token = {}
    page.token = token
    const current = () => page.token === token && this.pages.includes(page)
    page.stop = this.watchPage(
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
  }

  private onPageResult(page: Page<T>, result: PageResult<T>): void {
    page.result = result
    page.error = null
    const index = this.pages.indexOf(page)
    const next = this.pages[index + 1]
    if (next !== undefined && next.request.cursor !== result.continueCursor) {
      // This page's end moved: later pages started from a stale cursor. Reload them
      // from the new one, one after another, each with the size it had.
      const later = this.pages.splice(index + 1)
      for (const stale of later) stale.stop()
      this.queued = [...later.map((stale) => stale.request.numItems), ...this.queued]
      this.continueQueue(page, result)
    } else if (next === undefined && this.queued.length > 0) {
      this.continueQueue(page, result)
    }
    this.publish()
  }

  private continueQueue(last: Page<T>, result: PageResult<T>): void {
    const numItems = this.queued.shift()
    if (numItems === undefined) return
    if (result.isDone) {
      this.queued = []
      return
    }
    this.extendAfter(last, result.continueCursor, numItems)
  }

  private reset(): void {
    for (const page of this.pages) page.stop()
    this.pages = []
    this.queued = []
    this.snapshot = EMPTY_LOADING as unknown as PaginatedSnapshot<T>
  }

  private publish(): void {
    const results: T[] = []
    let loaded = 0
    for (const page of this.pages) {
      if (page.result === null) break
      results.push(...page.result.page)
      loaded++
    }
    const last = this.pages[this.pages.length - 1]
    let status: PaginatedStatus
    if (loaded === 0) status = 'loading'
    else if (loaded < this.pages.length || this.queued.length > 0) status = 'loadingMore'
    else status = last?.result?.isDone ? 'exhausted' : 'canLoadMore'
    const error = this.pages.find((page) => page.error !== null)?.error ?? null
    this.snapshot = { results, status, error }
    for (const listener of [...this.listeners]) listener()
  }
}
