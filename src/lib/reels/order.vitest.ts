import { describe, expect, test } from 'vitest'
import type { PostView } from '../../../convex/posts/types'
import { reelAt, reelDistance, settle, wantsMore, without } from './order'

const reel = (id: string, likes = 0) =>
  ({ postId: id, counts: { reactions: likes, comments: 0, reposts: 0 } }) as unknown as PostView
const id = (value: string) => value as PostView['postId']
const ids = (reels: readonly PostView[]) => reels.map((each) => each.postId)
const [a, b, c] = [reel('a'), reel('b'), reel('c')]

describe('settle', () => {
  test('keeps the order, takes the fresher copy, and adds what is new at the end', () => {
    const b2 = reel('b', 5)
    const settled = settle([a, b], [b2, c, a])
    expect(ids(settled)).toEqual(['a', 'b', 'c'])
    expect(settled[1]).toBe(b2)
  })

  test('keeps a reel that left the page', () => {
    expect(ids(settle([a, b], [c]))).toEqual(['a', 'b', 'c'])
    expect(ids(settle([a, b], []))).toEqual(['a', 'b'])
  })

  test('shows a reel once, though it came on two pages', () => {
    expect(ids(settle([], [a, b, reel('a', 2), c]))).toEqual(['a', 'b', 'c'])
    expect(ids(settle([a], [b, reel('b', 1), a]))).toEqual(['a', 'b'])
  })
})

describe('without', () => {
  test('moves on to the next reel, or back at the end', () => {
    expect(without([a, b, c], id('b'), id('b'))).toEqual({ reels: [a, c], activeId: 'c' })
    expect(without([a, b], id('b'), id('b'))).toEqual({ reels: [a], activeId: 'a' })
    expect(without([a], id('a'), id('a'))).toEqual({ reels: [], activeId: null })
  })

  test('stays on the reel in view when another goes', () => {
    expect(without([a, b, c], id('a'), id('b'))).toEqual({ reels: [b, c], activeId: 'b' })
    expect(without([a, b], id('z'), id('b'))).toEqual({ reels: [a, b], activeId: 'b' })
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
