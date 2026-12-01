import { describe, expect, test } from 'vitest'
import {
  AT_TOP_TOLERANCE,
  EMPTY_PILL,
  anchorCorrection,
  holdRows,
  isAtTop,
  newPostsAnnouncement,
  newPostsLabel,
  pickAnchor,
  pillAfterRows,
  pillAfterScroll,
  pillSeen,
  sameRowOrder,
  type FeedRow,
  type PillState,
} from './feed'

const row = (postId: string, isSelf = false, displayName = postId.toUpperCase()): FeedRow => ({ postId, author: { isSelf, displayName } })
const rowsOf = (...keys: string[]) => keys.map((key) => row(key))
const ids = (rows: readonly { postId: string }[]) => rows.map((r) => r.postId)
const AWAY = 400

/** The pill after the feed shows `before` (seen at the top), then `after` arrives while at `scrollY`. */
function arrive(before: FeedRow[], after: FeedRow[], scrollY: number): PillState {
  return pillAfterRows(pillSeen(before), after, scrollY).state
}

describe('isAtTop', () => {
  test('only the very top counts (overscroll included), so nothing can land above you unseen', () => {
    expect(isAtTop(0)).toBe(true)
    expect(isAtTop(-40)).toBe(true)
    expect(isAtTop(AT_TOP_TOLERANCE - 0.5)).toBe(true)
    expect(isAtTop(AT_TOP_TOLERANCE)).toBe(false)
    expect(isAtTop(12)).toBe(false)
  })
})

describe('the pill threshold matches scroll anchoring', () => {
  // For every scroll position: when a row arriving above makes the anchor hold your
  // place (so the new row lands out of sight), the pill shows; when it doesn't (you are
  // at the top and the row appears in front of you), the pill doesn't.
  test.each([0, 0.5, 1, 2, 30, 120, 239, 240, 241, 5000])('at scrollY %s', (scrollY) => {
    const held = anchorCorrection({ key: 'a', top: 500 }, 820, scrollY) !== 0
    const pill = arrive(rowsOf('a'), rowsOf('n', 'a'), scrollY).unseen > 0
    expect(pill).toBe(held)
  })
})

describe('pillAfterRows', () => {
  test('counts the rows that arrived above what you had seen', () => {
    expect(arrive(rowsOf('b', 'a'), rowsOf('d', 'c', 'b', 'a'), AWAY).unseen).toBe(2)
  })

  test('nothing on the first load, or when rows only arrive below (the next page)', () => {
    expect(pillAfterRows(EMPTY_PILL, rowsOf('b', 'a'), AWAY).state.unseen).toBe(0)
    expect(arrive(rowsOf('b', 'a'), rowsOf('b', 'a', 'z', 'y'), AWAY).unseen).toBe(0)
  })

  test('at the top, arrivals are shown in place and clear at once', () => {
    const result = pillAfterRows(pillSeen(rowsOf('a')), rowsOf('n', 'a'), 0)
    expect(result.state.unseen).toBe(0)
    expect(ids(result.arrived)).toEqual(['n'])
  })

  test('your own posts are not news', () => {
    expect(arrive(rowsOf('a'), [row('d'), row('c', true), row('a')], AWAY).unseen).toBe(1)
  })

  test('the top row you last saw disappearing does not clear the pill', () => {
    const shown = arrive(rowsOf('b', 'a'), rowsOf('n', 'b', 'a'), AWAY)
    expect(shown.unseen).toBe(1)
    // 'b' (the top you saw) is deleted: 'n' is still new.
    const after = pillAfterRows(shown, rowsOf('n', 'a'), AWAY).state
    expect(after.unseen).toBe(1)
    // More arrive: counted on top of it.
    expect(pillAfterRows(after, rowsOf('m', 'n', 'a'), AWAY).state.unseen).toBe(2)
  })

  test('every row you saw disappearing keeps the count it had', () => {
    const shown = arrive(rowsOf('b', 'a'), rowsOf('n', 'b', 'a'), AWAY)
    expect(pillAfterRows(shown, rowsOf('x', 'y'), AWAY).state.unseen).toBe(1)
  })

  test('the kept count survives the next update', () => {
    // 'n' is new; then everything you saw goes, leaving 'n' and an older 'x'.
    const shown = arrive(rowsOf('b', 'a'), rowsOf('n', 'b', 'a'), AWAY)
    const kept = pillAfterRows(shown, rowsOf('n', 'x'), AWAY).state
    expect(kept.unseen).toBe(1)
    // The next update (a reaction count changed, nothing moved) must not clear it.
    expect(pillAfterRows(kept, rowsOf('n', 'x'), AWAY).state.unseen).toBe(1)
    // And a new arrival adds to it.
    expect(pillAfterRows(kept, rowsOf('m', 'n', 'x'), AWAY).state.unseen).toBe(2)
  })

  test('a new post that is deleted again comes off the count', () => {
    const shown = arrive(rowsOf('a'), rowsOf('m', 'n', 'a'), AWAY)
    expect(pillAfterRows(shown, rowsOf('m', 'a'), AWAY).state.unseen).toBe(1)
  })

  test('reports the newly arrived rows for the announcement', () => {
    const first = pillAfterRows(pillSeen(rowsOf('a')), rowsOf('n', 'a'), AWAY)
    expect(ids(first.arrived)).toEqual(['n'])
    const second = pillAfterRows(first.state, rowsOf('m', 'n', 'a'), AWAY)
    expect(ids(second.arrived)).toEqual(['m'])
    expect(pillAfterRows(second.state, rowsOf('m', 'n', 'a'), AWAY).arrived).toEqual([])
  })
})

describe('pillAfterScroll', () => {
  test('clears only when you reach the top', () => {
    const shown = arrive(rowsOf('a'), rowsOf('n', 'a'), AWAY)
    expect(pillAfterScroll(shown, rowsOf('n', 'a'), 120)).toBe(shown)
    expect(pillAfterScroll(shown, rowsOf('n', 'a'), 0).unseen).toBe(0)
  })

  test('at the top with nothing new, keeps the same state', () => {
    const state = pillSeen(rowsOf('a'))
    expect(pillAfterScroll(state, rowsOf('a'), 0)).toBe(state)
  })
})

describe('newPostsAnnouncement', () => {
  test('names one author, counts several, and says nothing for none', () => {
    expect(newPostsAnnouncement([row('a', false, 'Ana')], 0)).toBe('New post from Ana')
    expect(newPostsAnnouncement(rowsOf('a', 'b'), 0)).toBe('2 new posts')
    expect(newPostsAnnouncement([], 3)).toBeNull()
  })

  test('while the pill shows, says what the pill says', () => {
    expect(newPostsAnnouncement([row('a', false, 'Ana')], 3)).toBe('3 new posts')
  })
})

describe('holdRows', () => {
  const v = (postId: string, version: number) => ({ postId, version })

  test('keeps the rows on screen, with their latest data', () => {
    const shown = [v('b', 1), v('a', 1)]
    expect(holdRows(shown, [v('n', 1), v('b', 2), v('a', 1)])).toEqual([v('b', 2), v('a', 1)])
  })

  test('rows removed meanwhile stay as they were until the scroll settles', () => {
    const shown = [v('b', 1), v('a', 1)]
    expect(holdRows(shown, [v('a', 1)])).toEqual([v('b', 1), v('a', 1)])
  })

  test('lets the next page in below', () => {
    const shown = [v('b', 1), v('a', 1)]
    expect(ids(holdRows(shown, [v('n', 1), v('b', 1), v('a', 1), v('z', 1)]))).toEqual(['b', 'a', 'z'])
  })

  test('the same array when nothing on screen changed, and everything on the first load', () => {
    const shown = [v('b', 1), v('a', 1)]
    expect(holdRows(shown, [v('n', 1), ...shown])).toBe(shown)
    const first = [v('a', 1)]
    expect(holdRows([], first)).toBe(first)
  })
})

describe('sameRowOrder', () => {
  test('compares keys only', () => {
    expect(sameRowOrder(rowsOf('a', 'b'), rowsOf('a', 'b'))).toBe(true)
    expect(sameRowOrder(rowsOf('a', 'b'), rowsOf('b', 'a'))).toBe(false)
    expect(sameRowOrder(rowsOf('a'), rowsOf('a', 'b'))).toBe(false)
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
    expect(anchorCorrection({ key: 'b', top: 940 }, 1260, 900)).toBe(320)
    expect(anchorCorrection({ key: 'b', top: 940 }, 890, 900)).toBe(-50)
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
