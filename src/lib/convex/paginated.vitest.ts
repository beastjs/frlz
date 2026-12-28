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
      if (sub.stopped) throw new Error('duplicate unsubscribe')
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

  /** An answer that asks to be split in two at `splitCursor`. */
  const split = (items: number[], continueCursor: string, splitCursor: string, isDone = false): PageResult<number> => ({
    ...page(items, continueCursor, isDone),
    pageStatus: 'SplitRecommended',
    splitCursor,
  })
  const ranges = (fake: ReturnType<typeof fakePages>) => fake.live().map((s) => [s.cursor, s.endCursor])

  test('a page the server asks to split becomes two, its rows staying until both have answered', () => {
    const { fake, store } = threePages()
    fake.at('c1').onResult(split([3, 4, 5], 'c2', 'mid'))
    expect(ranges(fake)).toEqual([[null, 'c1'], ['c2', null], ['c1', 'mid'], ['mid', 'c2']])
    expect(store.getSnapshot().results).toEqual([1, 2, 3, 4, 5, 6])
    fake.at('c1').onResult(page([3], 'mid'))
    expect(store.getSnapshot().results).toEqual([1, 2, 3, 4, 5, 6])
    fake.at('mid').onResult(page([4, 5], 'c2'))
    expect(store.getSnapshot()).toMatchObject({ results: [1, 2, 3, 4, 5, 6], status: 'canLoadMore' })
    // Both halves are ordinary live pages from here.
    fake.at('mid').onResult(page([4, 4.5, 5], 'c2'))
    expect(store.getSnapshot().results).toEqual([1, 2, 3, 4, 4.5, 5, 6])
  })

  test('rows missing from a page that was too much to read come back once it is split', () => {
    const { fake, store } = threePages()
    // Pinned, so it claims its whole range, though it stopped before row 5.
    fake.at('c1').onResult({ ...split([3, 4], 'c2', 'mid'), pageStatus: 'SplitRequired' })
    expect(store.getSnapshot()).toEqual({ results: [1, 2], status: 'loadingMore', error: null })
    store.loadMore(10)
    expect(fake.live()).toHaveLength(4)
    fake.at('c1').onResult(page([3], 'mid'))
    expect(store.getSnapshot()).toEqual({ results: [1, 2], status: 'loadingMore', error: null })
    fake.at('mid').onResult(page([4, 5], 'c2'))
    expect(store.getSnapshot().results).toEqual([1, 2, 3, 4, 5, 6])
  })

  test('a half can be split again', () => {
    const { fake, store } = threePages()
    fake.at('c1').onResult(split([3, 4, 5], 'c2', 'mid'))
    fake.at('c1').onResult({ ...split([3, 4], 'mid', 'quarter'), pageStatus: 'SplitRequired' })
    // Its sibling hasn't answered yet. The nested required split already
    // blocks more loads, even though the parent's split was only recommended.
    expect(store.getSnapshot()).toEqual({ results: [1, 2], status: 'loadingMore', error: null })
    store.loadMore(2)
    expect(fake.live()).toHaveLength(4)
    fake.at('mid').onResult(page([5], 'c2'))
    expect(store.getSnapshot().status).toBe('loadingMore')
    fake.at('c1').onResult(page([3], 'quarter'))
    fake.at('quarter').onResult(page([4], 'mid'))
    expect(ranges(fake)).toEqual([[null, 'c1'], ['c2', null], ['mid', 'c2'], ['c1', 'quarter'], ['quarter', 'mid']])
    expect(store.getSnapshot().results).toEqual([1, 2, 3, 4, 5, 6])
  })

  test('splitting the last page: more still loads after it, during the split or later', () => {
    for (const early of [true, false]) {
      const fake = fakePages()
      const store = new PaginatedQueryStore(fake.watchPage, 2)
      store.subscribe(() => {})
      fake.at(null).onResult(split([1, 2], 'c1', 'mid'))
      if (early) store.loadMore(2)
      fake.at(null).onResult(page([1], 'mid'))
      fake.at('mid').onResult(page([2], 'c1'))
      if (!early) store.loadMore(2)
      expect(store.getSnapshot()).toMatchObject({ results: [1, 2], status: 'loadingMore' })
      fake.at('c1').onResult(page([3], 'c2', true))
      expect(store.getSnapshot()).toMatchObject({ results: [1, 2, 3], status: 'exhausted' })
      expect(ranges(fake)).toHaveLength(3)
    }
  })

  test.each([undefined, null, '', 'c1', 'c2'])('an unusable required cursor %s fails closed and can recover', (splitCursor) => {
    const { fake, store } = threePages()
    fake.at('c1').onResult({ ...page([3], 'c2'), pageStatus: 'SplitRequired', splitCursor })
    expect(store.getSnapshot()).toEqual({ results: [1, 2], status: 'loadingMore', error: expect.any(Error) })
    fake.at('c1').onResult(page([3, 4, 5], 'c2'))
    expect(store.getSnapshot()).toEqual({ results: [1, 2, 3, 4, 5, 6], status: 'canLoadMore', error: null })
  })

  test('a recommendation without a usable cursor is left whole', () => {
    const { fake, store } = threePages()
    fake.at('c1').onResult({ ...page([3, 4, 5], 'c2'), pageStatus: 'SplitRecommended', splitCursor: null })
    fake.at('c1').onResult(split([3, 4, 5], 'c2', 'c2'))
    fake.at('c1').onResult(split([3, 4, 5], 'c2', 'c1'))
    expect(fake.live()).toHaveLength(3)
    expect(store.getSnapshot().results).toEqual([1, 2, 3, 4, 5, 6])
  })

  test('an error in a half shows until that half answers', () => {
    const { fake, store } = threePages()
    fake.at('c1').onResult(split([3, 4, 5], 'c2', 'mid'))
    const error = new Error('half')
    fake.at('mid').onError(error)
    expect(store.getSnapshot().error).toBe(error)
    fake.at('mid').onResult(page([4, 5], 'c2'))
    expect(store.getSnapshot().error).toBeNull()
  })

  test('nothing is left running when a page is dropped, or everyone leaves, mid-split', () => {
    const { fake } = threePages()
    fake.at('c1').onResult(split([3, 4, 5], 'c2', 'mid'))
    fake.at(null).onResult(page([1, 2], 'c1b'))
    expect(ranges(fake)).toEqual([[null, 'c1b'], ['c1b', null]])

    const other = fakePages()
    const store = new PaginatedQueryStore(other.watchPage, 2)
    const off = store.subscribe(() => {})
    other.at(null).onResult(split([1, 2], 'c1', 'mid'))
    off()
    expect(other.live()).toHaveLength(0)
  })

  test('mid-split teardown consumes only its own handles and ignores delayed callbacks', () => {
    const fake = fakePages()
    const first = new PaginatedQueryStore(fake.watchPage, 2)
    const other = new PaginatedQueryStore(fake.watchPage, 2)
    const off = first.subscribe(() => {})
    const also = first.subscribe(() => {})
    const parent = fake.at(null)
    const leave = other.subscribe(() => {})
    const shared = fake.live()[1]!
    parent.onResult(split([1], 'end', 'mid'))
    const late = fake.at('mid')
    off()
    expect(fake.live()).toHaveLength(3)
    also()
    expect(fake.live()).toEqual([shared])
    late.onResult(page([99], 'end'))
    late.onError(new Error('late'))
    shared.onResult(page([2], 'end', true))
    expect(first.getSnapshot()).toEqual({ results: [], status: 'loading', error: null })
    expect(other.getSnapshot().results).toEqual([2])
    leave()
    expect(fake.live()).toHaveLength(0)
  })

  test('required splits hold Back restoration until both halves settle, even if the parent said done', () => {
    const fake = fakePages()
    const store = new PaginatedQueryStore(fake.watchPage, 24, 2)
    store.subscribe(() => {})
    fake.at(null).onResult({ ...split([9], 'end', 'mid', true), pageStatus: 'SplitRequired' })
    expect(store.getSnapshot()).toEqual({ results: [], status: 'loading', error: null })
    fake.at('mid').onResult(page([2], 'end'))
    expect(store.getSnapshot().status).toBe('loading')
    fake.at(null).onResult(page([1], 'mid'))
    expect(store.getSnapshot()).toEqual({ results: [1, 2], status: 'loadingMore', error: null })
    fake.at('end').onResult(page([3], 'done', true))
    expect(store.getSnapshot()).toEqual({ results: [1, 2, 3], status: 'exhausted', error: null })
  })

  test('moving a cursor re-keys a completed split as one original page, keeping its target', () => {
    const { fake, store } = threePages()
    fake.at('c1').onResult(split([3, 4, 5], 'c2', 'mid'))
    fake.at('c1').onResult(page([3], 'mid'))
    fake.at('mid').onResult(page([4, 5], 'c2'))
    fake.at(null).onResult(page([1, 2], 'new'))
    expect(fake.at('new').numItems).toBe(3)
    fake.at('new').onResult(page([3, 4, 5], 'next'))
    expect(fake.at('next').numItems).toBe(1)
    fake.at('next').onResult(page([6], 'end'))
    expect(store.getSnapshot()).toEqual({ results: [1, 2, 3, 4, 5, 6], status: 'canLoadMore', error: null })
  })

  test('sparse recommendations retain the original target and stop at two live ranges', () => {
    const fake = fakePages()
    const store = new PaginatedQueryStore(fake.watchPage, 24)
    store.subscribe(() => {})
    fake.at(null).onResult(split([], '1000', '500'))
    fake.at(null).onResult(split([], '500', '250'))
    fake.at('500').onResult(split([], '1000', '750'))
    expect(fake.subs.map((sub) => sub.numItems)).toEqual([24, 24, 24])
    expect(ranges(fake)).toEqual([[null, '500'], ['500', '1000']])
    expect(store.getSnapshot().status).toBe('canLoadMore')
  })

  test('even repeated mandatory splits have a per-load ceiling and fail visibly', () => {
    const fake = fakePages()
    const store = new PaginatedQueryStore(fake.watchPage, 24)
    const off = store.subscribe(() => {})
    for (let i = 0; i < 70 && i < fake.subs.length; i++) {
      const sub = fake.subs[i]!
      sub.onResult({ ...split([], sub.endCursor ?? 'end', 'mid' + i), pageStatus: 'SplitRequired' })
    }
    expect(fake.live()).toHaveLength(32)
    expect(fake.subs).toHaveLength(63)
    expect(store.getSnapshot()).toEqual({ results: [], status: 'loading', error: expect.any(Error) })
    off()
    expect(fake.live()).toHaveLength(0)
  })

  test('starting with several pages loads each in turn, at its own size', () => {
    const fake = fakePages()
    const store = new PaginatedQueryStore(fake.watchPage, 2, 3)
    store.subscribe(() => {})
    expect(ranges(fake)).toEqual([[null, null]])
    fake.at(null).onResult(page([1, 2], 'c1'))
    expect(store.getSnapshot()).toMatchObject({ results: [1, 2], status: 'loadingMore' })
    fake.at('c1').onResult(page([3], 'c2'))
    fake.at('c2').onResult(page([4, 5], 'c3'))
    expect(fake.live().map((s) => s.numItems)).toEqual([2, 2, 2])
    expect(store.getSnapshot()).toMatchObject({ results: [1, 2, 3, 4, 5], status: 'canLoadMore' })
  })

  test('starting with several pages stops at the end of a list that has shrunk', () => {
    const fake = fakePages()
    const store = new PaginatedQueryStore(fake.watchPage, 2, 3)
    store.subscribe(() => {})
    fake.at(null).onResult(page([1], 'c1', true))
    expect(fake.live()).toHaveLength(1)
    expect(store.getSnapshot()).toMatchObject({ results: [1], status: 'exhausted' })
  })
})
