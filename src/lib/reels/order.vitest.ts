import { describe, expect, test } from 'vitest'
import type { PostView } from '../../../convex/posts/types'
import { allowedReel, reelAt, reelDistance, settle, wantsMore, without, type ReelPlace } from './order'

const reel = (id: string, likes = 0) =>
  ({ postId: id, counts: { reactions: likes, comments: 0, reposts: 0 } }) as unknown as PostView
const id = (value: string) => value as PostView['postId']
const place = (post: PostView): ReelPlace => ({ postId: post.postId, post })
const ids = (places: readonly ReelPlace[]) => places.map((each) => each.postId)
const [a, b, c] = [reel('a'), reel('b'), reel('c')]
const [atA, atB, atC] = [a, b, c].map(place) as [ReelPlace, ReelPlace, ReelPlace]

describe('settle', () => {
  test('keeps the order, takes the fresher copy, and adds what is new at the end', () => {
    const b2 = reel('b', 5)
    const settled = settle([atA, atB], [b2, c, a])
    expect(ids(settled)).toEqual(['a', 'b', 'c'])
    expect(settled[1]!.post).toBe(b2)
  })

  test('a reel that left the feed keeps its place, but not what it showed', () => {
    expect(settle([atA, atB], [c])).toEqual([{ postId: 'a', post: null }, { postId: 'b', post: null }, atC])
    expect(settle([atA, atB], [])).toEqual([{ postId: 'a', post: null }, { postId: 'b', post: null }])
  })

  test('the places of an earlier visit fill in as the feed brings them back', () => {
    const places = settle([{ postId: id('b'), post: null }, { postId: id('a'), post: null }], [a])
    expect(places).toEqual([{ postId: 'b', post: null }, atA])
  })

  test('shows a reel once, though it came on two pages', () => {
    expect(ids(settle([], [a, b, reel('a', 2), c]))).toEqual(['a', 'b', 'c'])
    expect(ids(settle([atA], [b, reel('b', 1), a]))).toEqual(['a', 'b'])
  })
})

describe('allowedReel', () => {
  const loading = { value: undefined, error: null }
  const failed = new Error('offline')

  test('nothing of a restored reel shows until the server allows it, however long that takes or if it fails', () => {
    expect(allowedReel(null, loading)).toBeNull()
    expect(allowedReel(null, { value: undefined, error: failed })).toBeNull()
    expect(allowedReel(null, { value: a, error: null })).toBe(a)
  })

  test('an answer that has since failed no longer counts', () => {
    expect(allowedReel(null, { value: a, error: failed })).toBeNull()
  })

  test('one the live feed is showing is allowed already, so a swipe never waits', () => {
    expect(allowedReel(a, loading)).toBe(a)
    expect(allowedReel(a, { value: undefined, error: failed })).toBe(a)
    const a2 = reel('a', 2)
    expect(allowedReel(a, { value: a2, error: null })).toBe(a2)
  })

  test('a refusal wins over the feed', () => {
    expect(allowedReel(a, { value: null, error: null })).toBeNull()
  })
})

describe('without', () => {
  test('moves on to the next reel, or back at the end', () => {
    expect(without([atA, atB, atC], id('b'), id('b'))).toEqual({ reels: [atA, atC], activeId: 'c' })
    expect(without([atA, atB], id('b'), id('b'))).toEqual({ reels: [atA], activeId: 'a' })
    expect(without([atA], id('a'), id('a'))).toEqual({ reels: [], activeId: null })
  })

  test('stays on the reel in view when another goes', () => {
    expect(without([atA, atB, atC], id('a'), id('b'))).toEqual({ reels: [atB, atC], activeId: 'b' })
    expect(without([atA, atB], id('z'), id('b'))).toEqual({ reels: [atA, atB], activeId: 'b' })
  })
})

describe('wantsMore', () => {
  test('with fewer than four reels after the one in view', () => {
    expect(wantsMore('canLoadMore', 8, 12)).toBe(true)
    expect(wantsMore('canLoadMore', 7, 12)).toBe(false)
    expect(wantsMore('canLoadMore', 5, 12)).toBe(false)
  })

  test("an empty page isn't the end", () => {
    expect(wantsMore('canLoadMore', 0, 0)).toBe(true)
  })

  test('only when there is more and none is on its way', () => {
    expect(wantsMore('exhausted', 0, 0)).toBe(false)
    expect(wantsMore('loadingMore', 0, 0)).toBe(false)
    expect(wantsMore('loading', 0, 0)).toBe(false)
  })
})

test('reelDistance: near is one away, either side', () => {
  expect([0, 1, 2, 3, 4].map((index) => reelDistance(index, 2))).toEqual(['far', 'near', 'active', 'near', 'far'])
})

test('reelAt: the reel at least 60% visible, none in between', () => {
  expect(reelAt(0, 800)).toBe(0)
  expect(reelAt(320, 800)).toBe(0)
  expect(reelAt(400, 800)).toBeNull()
  expect(reelAt(480, 800)).toBe(1)
  expect(reelAt(1600, 800)).toBe(2)
  expect(reelAt(0, 0)).toBeNull()
})
