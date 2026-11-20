import { describe, expect, test } from 'vitest'
import { PaginatedQueryStore, type PageResult } from './paginated'

/** A fake backend: every page subscription is recorded and answered by hand. */
function fakePages() {
  const subs: {
    cursor: string | null
    numItems: number
    onResult: (r: PageResult<number>) => void
    onError: (e: Error) => void
    stopped: boolean
  }[] = []
  const watchPage = (
    cursor: string | null,
    numItems: number,
    onResult: (r: PageResult<number>) => void,
    onError: (e: Error) => void,
  ) => {
    const sub = { cursor, numItems, onResult, onError, stopped: false }
    subs.push(sub)
    return () => {
      sub.stopped = true
    }
  }
  return { subs, watchPage, live: () => subs.filter((s) => !s.stopped) }
}

const page = (items: number[], continueCursor: string, isDone = false): PageResult<number> => ({
  page: items,
  continueCursor,
  isDone,
})

describe('PaginatedQueryStore', () => {
  test('loads the first page once someone subscribes', () => {
    const fake = fakePages()
    const store = new PaginatedQueryStore(fake.watchPage, 2)
    expect(store.getSnapshot()).toMatchObject({ results: [], status: 'loading' })
    expect(fake.subs).toHaveLength(0)
    store.subscribe(() => {})
    expect(fake.subs).toHaveLength(1)
    expect(fake.subs[0]).toMatchObject({ cursor: null, numItems: 2 })
  })

  test('canLoadMore, then loadingMore, then results concatenate in page order', () => {
    const fake = fakePages()
    const store = new PaginatedQueryStore(fake.watchPage, 2)
    let notified = 0
    store.subscribe(() => notified++)
    fake.subs[0].onResult(page([1, 2], 'c1'))
    expect(store.getSnapshot()).toMatchObject({ results: [1, 2], status: 'canLoadMore' })
    store.loadMore(3)
    expect(fake.subs[1]).toMatchObject({ cursor: 'c1', numItems: 3 })
    expect(store.getSnapshot()).toMatchObject({ results: [1, 2], status: 'loadingMore' })
    fake.subs[1].onResult(page([3, 4, 5], 'c2', true))
    expect(store.getSnapshot()).toMatchObject({ results: [1, 2, 3, 4, 5], status: 'exhausted' })
    expect(notified).toBeGreaterThanOrEqual(3)
  })

  test('each page stays live: an update to an earlier page replaces just that page', () => {
    const fake = fakePages()
    const store = new PaginatedQueryStore(fake.watchPage, 2)
    store.subscribe(() => {})
    fake.subs[0].onResult(page([1, 2], 'c1'))
    store.loadMore(2)
    fake.subs[1].onResult(page([3, 4], 'c2'))
    fake.subs[0].onResult(page([0, 1, 2], 'c1'))
    expect(store.getSnapshot().results).toEqual([0, 1, 2, 3, 4])
  })

  test('loadMore does nothing unless more can be loaded', () => {
    const fake = fakePages()
    const store = new PaginatedQueryStore(fake.watchPage, 2)
    store.subscribe(() => {})
    store.loadMore(2)
    expect(fake.subs).toHaveLength(1)
    fake.subs[0].onResult(page([1], 'c1', true))
    store.loadMore(2)
    expect(fake.subs).toHaveLength(1)
  })

  test('a moved cursor re-keys the pages after it', () => {
    const fake = fakePages()
    const store = new PaginatedQueryStore(fake.watchPage, 2)
    store.subscribe(() => {})
    fake.subs[0].onResult(page([1, 2], 'c1'))
    store.loadMore(2)
    fake.subs[1].onResult(page([3, 4], 'c2'))
    fake.subs[0].onResult(page([1, 2], 'c1b'))
    expect(fake.subs[1].stopped).toBe(true)
    expect(fake.live()).toHaveLength(2)
    expect(fake.live()[1]).toMatchObject({ cursor: 'c1b', numItems: 2 })
    expect(store.getSnapshot()).toMatchObject({ results: [1, 2], status: 'loadingMore' })
  })

  test('the snapshot keeps its identity until something changes', () => {
    const fake = fakePages()
    const store = new PaginatedQueryStore(fake.watchPage, 2)
    store.subscribe(() => {})
    fake.subs[0].onResult(page([1, 2], 'c1'))
    expect(store.getSnapshot()).toBe(store.getSnapshot())
  })

  test('an error is exposed on the snapshot', () => {
    const fake = fakePages()
    const store = new PaginatedQueryStore(fake.watchPage, 2)
    store.subscribe(() => {})
    const error = new Error('nope')
    fake.subs[0].onError(error)
    expect(store.getSnapshot().error).toBe(error)
  })

  test('the last unsubscribe stops every page; a new subscriber starts over', () => {
    const fake = fakePages()
    const store = new PaginatedQueryStore(fake.watchPage, 2)
    const off = store.subscribe(() => {})
    fake.subs[0].onResult(page([1, 2], 'c1'))
    store.loadMore(2)
    off()
    expect(fake.live()).toHaveLength(0)
    store.subscribe(() => {})
    expect(fake.live()).toHaveLength(1)
    expect(store.getSnapshot()).toMatchObject({ results: [], status: 'loading' })
  })
})
