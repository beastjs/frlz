// A paginated query as an external store for `useSyncExternalStore` (see hooks.ts).
// Each loaded page is its own live subscription keyed by its start cursor; results are
// the pages concatenated in order. If an earlier page's end cursor moves, the pages
// after it are re-keyed (resubscribed from the new cursor).

export interface PageResult<T> {
  page: T[]
  isDone: boolean
  continueCursor: string
}

export type PaginatedStatus = 'loading' | 'loadingMore' | 'canLoadMore' | 'exhausted'

export interface PaginatedSnapshot<T> {
  results: T[]
  status: PaginatedStatus
  error: Error | null
}

/** Subscribes to one page; returns its stop function. */
export type WatchPage<T> = (
  cursor: string | null,
  numItems: number,
  onResult: (result: PageResult<T>) => void,
  onError: (error: Error) => void,
) => () => void

interface Page<T> {
  cursor: string | null
  numItems: number
  result: PageResult<T> | null
  stop: () => void
}

const EMPTY_LOADING = { results: [], status: 'loading', error: null } as const

export class PaginatedQueryStore<T> {
  private listeners = new Set<() => void>()
  private pages: Page<T>[] = []
  private error: Error | null = null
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
      this.addPage(last.result.continueCursor, numItems)
      this.publish()
    }
  }

  private addPage(cursor: string | null, numItems: number): void {
    const page: Page<T> = { cursor, numItems, result: null, stop: () => {} }
    this.pages.push(page)
    page.stop = this.watchPage(
      cursor,
      numItems,
      (result) => this.onPageResult(page, result),
      (error) => {
        this.error = error
        this.publish()
      },
    )
  }

  private onPageResult(page: Page<T>, result: PageResult<T>): void {
    const index = this.pages.indexOf(page)
    if (index === -1) return
    page.result = result
    const next = this.pages[index + 1]
    if (next !== undefined && (result.isDone || next.cursor !== result.continueCursor)) {
      // Later pages started from a cursor that no longer ends this page: re-key them.
      const numItems = next.numItems
      for (const stale of this.pages.splice(index + 1)) stale.stop()
      if (!result.isDone) this.addPage(result.continueCursor, numItems)
    }
    this.publish()
  }

  private reset(): void {
    for (const page of this.pages) page.stop()
    this.pages = []
    this.error = null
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
    else if (loaded < this.pages.length) status = 'loadingMore'
    else status = last?.result?.isDone ? 'exhausted' : 'canLoadMore'
    this.snapshot = { results, status, error: this.error }
    for (const listener of [...this.listeners]) listener()
  }
}
