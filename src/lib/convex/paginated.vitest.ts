import { describe, expect, test } from 'vitest'
import { PaginatedQueryStore, type PageRequest, type PageResult } from './paginated'

type Sub = PageRequest & {
  onResult: (r: PageResult<number>) => void
  onError: (e: Error) => void
  stopped: boolean
}

/** A fake backend: every page subscription is recorded and answered by hand. */
function fakePages() {
  const subs: Sub[] = []
  const watchPage = (
    request: PageRequest,
    onResult: (r: PageResult<number>) => void,
    onError: (e: Error) => void,
  ) => {
    const sub: Sub = { ...request, onResult, onError, stopped: false }
    subs.push(sub)
    return () => {
      sub.stopped = true
    }
  }
  const live = () => subs.filter((s) => !s.stopped)
  /** The live subscription for the page starting at `cursor`. */
  const at = (cursor: string | null) => {
    const found = live().find((s) => s.cursor === cursor)
    if (!found) throw new Error(`no live page at ${cursor}`)
    return found
  }
  return { subs, watchPage, live, at }
}

const page = (items: number[], continueCursor: string, isDone = false): PageResult<number> => ({
  page: items,
  continueCursor,
  isDone,
})

/** Three loaded pages: [1,2] c1 | [3,4,5] c2 | [6] c3 (more to load). */
function threePages() {
  const fake = fakePages()
  const store = new PaginatedQueryStore(fake.watchPage, 2)
  store.subscribe(() => {})
  fake.at(null).onResult(page([1, 2], 'c1'))
  store.loadMore(3)
  fake.at('c1').onResult(page([3, 4, 5], 'c2'))
  store.loadMore(1)
  fake.at('c2').onResult(page([6], 'c3'))
  return { fake, store }
}

describe('PaginatedQueryStore', () => {
  test('loads the first page once someone subscribes', () => {
    const fake = fakePages()
    const store = new PaginatedQueryStore(fake.watchPage, 2)
    expect(store.getSnapshot()).toMatchObject({ results: [], status: 'loading' })
    expect(fake.subs).toHaveLength(0)
    store.subscribe(() => {})
    expect(fake.subs).toHaveLength(1)
    expect(fake.subs[0]).toMatchObject({ cursor: null, numItems: 2, endCursor: null })
  })

  test('canLoadMore, then loadingMore, then results concatenate in page order', () => {
    const fake = fakePages()
    const store = new PaginatedQueryStore(fake.watchPage, 2)
    let notified = 0
    store.subscribe(() => notified++)
    fake.at(null).onResult(page([1, 2], 'c1'))
    expect(store.getSnapshot()).toMatchObject({ results: [1, 2], status: 'canLoadMore' })
    store.loadMore(3)
    expect(fake.at('c1')).toMatchObject({ numItems: 3, endCursor: null })
    expect(store.getSnapshot()).toMatchObject({ results: [1, 2], status: 'loadingMore' })
    fake.at('c1').onResult(page([3, 4, 5], 'c2', true))
    expect(store.getSnapshot()).toMatchObject({ results: [1, 2, 3, 4, 5], status: 'exhausted' })
    expect(notified).toBeGreaterThanOrEqual(3)
  })

  test('loading more pins the previous last page at its end cursor, keeping its rows on screen', () => {
    const fake = fakePages()
    const store = new PaginatedQueryStore(fake.watchPage, 2)
    store.subscribe(() => {})
    fake.at(null).onResult(page([1, 2], 'c1'))
    store.loadMore(2)
    expect(fake.at(null)).toMatchObject({ numItems: 2, endCursor: 'c1' })
    expect(fake.live()).toHaveLength(2)
    // The pinned resubscription has not answered yet: the old rows stay.
    expect(store.getSnapshot().results).toEqual([1, 2])
  })

  test('an insert into the first of three pages keeps every page, in order', () => {
    const { fake, store } = threePages()
    expect(fake.live().map((s) => [s.cursor, s.endCursor])).toEqual([
      [null, 'c1'],
      ['c1', 'c2'],
      ['c2', null],
    ])
    // A new row lands in page 0; pinned at c1, the page grows instead of shifting.
    fake.at(null).onResult(page([0, 1, 2], 'c1'))
    expect(fake.live()).toHaveLength(3)
    expect(store.getSnapshot()).toMatchObject({ results: [0, 1, 2, 3, 4, 5, 6], status: 'canLoadMore' })
  })

  test('a new row at the top of the only loaded page pushes its last row to the next page, not out of the list', () => {
    // The Home feed's first page is unpinned until a second page loads: a new post
    // arriving there keeps the page at its size and moves its end cursor.
    const fake = fakePages()
    const store = new PaginatedQueryStore(fake.watchPage, 2)
    store.subscribe(() => {})
    fake.at(null).onResult(page([1, 2], 'c1'))
    fake.at(null).onResult(page([0, 1], 'c0'))
    expect(store.getSnapshot()).toMatchObject({ results: [0, 1], status: 'canLoadMore' })
    store.loadMore(2)
    // The next page starts where the page ends now, so row 2 comes back there.
    expect(fake.live().map((s) => [s.cursor, s.endCursor])).toEqual([
      [null, 'c0'],
      ['c0', null],
    ])
    fake.at('c0').onResult(page([2, 3], 'c2'))
    expect(store.getSnapshot().results).toEqual([0, 1, 2, 3])
  })

  test('a delete from a middle page keeps every page, in order', () => {
    const { fake, store } = threePages()
    fake.at('c1').onResult(page([3, 5], 'c2'))
    expect(fake.live()).toHaveLength(3)
    expect(store.getSnapshot().results).toEqual([1, 2, 3, 5, 6])
  })

  test('each page stays live: an update to an earlier page replaces just that page', () => {
    const fake = fakePages()
    const store = new PaginatedQueryStore(fake.watchPage, 2)
    store.subscribe(() => {})
    fake.at(null).onResult(page([1, 2], 'c1'))
    store.loadMore(2)
    fake.at('c1').onResult(page([3, 4], 'c2'))
    fake.at(null).onResult(page([0, 1, 2], 'c1'))
    expect(store.getSnapshot().results).toEqual([0, 1, 2, 3, 4])
  })

  test('loadMore does nothing unless more can be loaded', () => {
    const fake = fakePages()
    const store = new PaginatedQueryStore(fake.watchPage, 2)
    store.subscribe(() => {})
    store.loadMore(2)
    expect(fake.subs).toHaveLength(1)
    fake.at(null).onResult(page([1], 'c1', true))
    store.loadMore(2)
    expect(fake.subs).toHaveLength(1)
  })

  test('if an end cursor still moves, every later page is re-keyed with its size kept', () => {
    const { fake, store } = threePages()
    fake.at(null).onResult(page([1, 2], 'c1b'))
    // Pages 1 and 2 restart from the new cursor, one after the other, same sizes.
    expect(fake.live().map((s) => [s.cursor, s.numItems])).toEqual([
      [null, 2],
      ['c1b', 3],
    ])
    expect(store.getSnapshot()).toMatchObject({ results: [1, 2], status: 'loadingMore' })
    fake.at('c1b').onResult(page([3, 4, 5], 'c2b'))
    expect(fake.live().map((s) => [s.cursor, s.numItems, s.endCursor])).toEqual([
      [null, 2, 'c1b'],
      ['c1b', 3, 'c2b'],
      ['c2b', 1, null],
    ])
    fake.at('c2b').onResult(page([6], 'c3b'))
    expect(store.getSnapshot()).toMatchObject({ results: [1, 2, 3, 4, 5, 6], status: 'canLoadMore' })
  })

  test('the snapshot keeps its identity until something changes', () => {
    const fake = fakePages()
    const store = new PaginatedQueryStore(fake.watchPage, 2)
    store.subscribe(() => {})
    fake.at(null).onResult(page([1, 2], 'c1'))
    expect(store.getSnapshot()).toBe(store.getSnapshot())
  })

  test('an error is exposed on the snapshot', () => {
    const fake = fakePages()
    const store = new PaginatedQueryStore(fake.watchPage, 2)
    store.subscribe(() => {})
    const error = new Error('nope')
    fake.at(null).onError(error)
    expect(store.getSnapshot().error).toBe(error)
  })

  test("a page's error clears when that page next returns results", () => {
    const fake = fakePages()
    const store = new PaginatedQueryStore(fake.watchPage, 2)
    store.subscribe(() => {})
    fake.at(null).onError(new Error('blip'))
    fake.at(null).onResult(page([1, 2], 'c1'))
    expect(store.getSnapshot()).toMatchObject({ results: [1, 2], status: 'canLoadMore', error: null })
  })

  test('one page recovering does not hide another page still failing', () => {
    const { fake, store } = threePages()
    const error = new Error('page 2 failed')
    fake.at('c2').onError(error)
    fake.at(null).onError(new Error('page 0 blip'))
    fake.at(null).onResult(page([1, 2], 'c1'))
    expect(store.getSnapshot().error).toBe(error)
  })

  test('an error from a page that was re-keyed away is ignored', () => {
    const { fake, store } = threePages()
    const stale = fake.at('c2')
    fake.at(null).onResult(page([1, 2], 'c1b'))
    expect(stale.stopped).toBe(true)
    stale.onError(new Error('late'))
    stale.onResult(page([99], 'zz'))
    expect(store.getSnapshot().error).toBeNull()
    expect(store.getSnapshot().results).toEqual([1, 2])
  })

  test('answers from a pinned page’s replaced subscription are ignored', () => {
    const fake = fakePages()
    const store = new PaginatedQueryStore(fake.watchPage, 2)
    store.subscribe(() => {})
    const unpinned = fake.at(null)
    unpinned.onResult(page([1, 2], 'c1'))
    store.loadMore(2)
    unpinned.onError(new Error('late'))
    unpinned.onResult(page([9], 'c9'))
    expect(store.getSnapshot()).toMatchObject({ results: [1, 2], error: null })
  })

  test('the last unsubscribe stops every page; a new subscriber starts over', () => {
    const fake = fakePages()
    const store = new PaginatedQueryStore(fake.watchPage, 2)
    const off = store.subscribe(() => {})
    fake.at(null).onResult(page([1, 2], 'c1'))
    store.loadMore(2)
    off()
    expect(fake.live()).toHaveLength(0)
    store.subscribe(() => {})
    expect(fake.live()).toHaveLength(1)
    expect(store.getSnapshot()).toMatchObject({ results: [], status: 'loading' })
  })
})
