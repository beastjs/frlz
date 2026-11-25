import { describe, expect, test } from 'vitest'
import { PILL_SCROLL_THRESHOLD, anchorCorrection, arrivedAbove, newPostsLabel, pickAnchor, showNewPostsPill } from './feed'

const row = (postId: string, isSelf = false) => ({ postId, author: { isSelf } })
const ids = (rows: { postId: string }[]) => rows.map((r) => r.postId)

describe('arrivedAbove', () => {
  test('the rows newer than the previous top', () => {
    expect(ids(arrivedAbove([row('c'), row('b'), row('a')], 'a'))).toEqual(['c', 'b'])
  })

  test('nothing on the first load, or when nothing arrived', () => {
    expect(arrivedAbove([row('a')], null)).toEqual([])
    expect(arrivedAbove([row('a'), row('z')], 'a')).toEqual([])
  })

  test('nothing when the previous top is gone (the list was replaced)', () => {
    expect(arrivedAbove([row('c'), row('b')], 'a')).toEqual([])
  })

  test('your own posts are not news', () => {
    expect(ids(arrivedAbove([row('d'), row('c', true), row('a')], 'a'))).toEqual(['d'])
  })
})

describe('showNewPostsPill', () => {
  test('only with unseen posts and the top out of sight', () => {
    expect(showNewPostsPill(2, PILL_SCROLL_THRESHOLD + 1)).toBe(true)
    expect(showNewPostsPill(2, PILL_SCROLL_THRESHOLD)).toBe(false)
    expect(showNewPostsPill(0, 5000)).toBe(false)
  })
})

describe('scroll anchoring', () => {
  const rows = [
    { key: 'a', top: -300, bottom: 40 },
    { key: 'b', top: 40, bottom: 400 },
    { key: 'c', top: 400, bottom: 700 },
  ]

  test('anchors on the first row still showing below the header', () => {
    expect(pickAnchor(rows, 56)).toEqual({ key: 'b', top: 40 })
    expect(pickAnchor(rows, 0)).toEqual({ key: 'a', top: -300 })
    expect(pickAnchor([], 56)).toBeNull()
  })

  test('scrolls by however far the anchor moved', () => {
    // A 320 px post landed above: the row you were reading moved down by 320.
    expect(anchorCorrection({ key: 'b', top: 40 }, 360, 900)).toBe(320)
    expect(anchorCorrection({ key: 'b', top: 40 }, -10, 900)).toBe(-50)
  })

  test('leaves the scroll alone at the top, when the row is gone, or when it barely moved', () => {
    expect(anchorCorrection({ key: 'b', top: 40 }, 360, 0)).toBe(0)
    expect(anchorCorrection({ key: 'b', top: 40 }, null, 900)).toBe(0)
    expect(anchorCorrection(null, 360, 900)).toBe(0)
    expect(anchorCorrection({ key: 'b', top: 40 }, 40.4, 900)).toBe(0)
  })
})

describe('newPostsLabel', () => {
  test('counts, singular and capped at a page', () => {
    expect(newPostsLabel(1)).toBe('1 new post')
    expect(newPostsLabel(4)).toBe('4 new posts')
    expect(newPostsLabel(20)).toBe('20+ new posts')
    expect(newPostsLabel(57)).toBe('20+ new posts')
  })
})
