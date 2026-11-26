import { describe, expect, test } from 'vitest'
import type { Id } from '../../../convex/_generated/dataModel'
import type { CommentView } from '../../../convex/comments/types'
import {
  COMMENT_WARN_AT,
  clearDraft,
  commentBoxSummary,
  commentCountLabel,
  draftKey,
  getDraft,
  likeButtonLabel,
  repliesToggleLabel,
  replyPrefill,
  sendsOnEnter,
  setDraft,
  shownLikeCount,
  threadRows,
  replyRows,
  settleLocal,
  uniqueComments,
  type LocalComment,
} from './comments'

const id = (value: string) => value as Id<'comments'>

function view(commentId: string, overrides: Partial<CommentView> = {}): CommentView {
  return {
    commentId: id(commentId),
    postId: 'p1' as Id<'posts'>,
    parentId: null,
    author: null,
    text: commentId,
    deleted: false,
    pinned: false,
    createdAt: 0,
    likes: 0,
    viewerLiked: false,
    replies: 0,
    canDelete: false,
    canPin: false,
    ...overrides,
  }
}

const local = (key: string, status: LocalComment['status'], comment: CommentView): LocalComment => ({ key, status, comment })

describe('commentBoxSummary', () => {
  test('empty and whitespace can not be sent, and say nothing', () => {
    expect(commentBoxSummary('', false)).toMatchObject({ canSend: false, problem: null, level: 'normal', length: 0 })
    expect(commentBoxSummary('   \n', false)).toMatchObject({ canSend: false, problem: null })
  })

  test('counts trimmed characters as people count them', () => {
    expect(commentBoxSummary('  🙂🙂  ', false)).toMatchObject({ length: 2, remaining: 998, canSend: true })
  })

  test('warns near the limit and stops past it', () => {
    expect(commentBoxSummary('x'.repeat(COMMENT_WARN_AT), false).level).toBe('warn')
    expect(commentBoxSummary('x'.repeat(1000), false)).toMatchObject({ level: 'warn', canSend: true, remaining: 0 })
    expect(commentBoxSummary('x'.repeat(1001), false)).toMatchObject({ level: 'over', canSend: false, remaining: -1 })
    expect(commentBoxSummary('x'.repeat(1001), false).problem).toMatch(/1,000/)
  })

  test('a send in flight blocks another', () => {
    expect(commentBoxSummary('hi', true).canSend).toBe(false)
  })
})

describe('sendsOnEnter', () => {
  const key = (overrides: Partial<{ key: string; shiftKey: boolean; isComposing: boolean; metaKey: boolean; ctrlKey: boolean }>) => ({
    key: 'Enter',
    shiftKey: false,
    isComposing: false,
    metaKey: false,
    ctrlKey: false,
    ...overrides,
  })

  test('Enter sends on desktop; Shift+Enter is a new line', () => {
    expect(sendsOnEnter(key({}), true)).toBe(true)
    expect(sendsOnEnter(key({ shiftKey: true }), true)).toBe(false)
  })

  test('on touch, Enter is a new line; Cmd/Ctrl+Enter sends anywhere', () => {
    expect(sendsOnEnter(key({}), false)).toBe(false)
    expect(sendsOnEnter(key({ metaKey: true }), false)).toBe(true)
    expect(sendsOnEnter(key({ ctrlKey: true }), false)).toBe(true)
  })

  test('never while an IME is composing, and only for Enter', () => {
    expect(sendsOnEnter(key({ isComposing: true }), true)).toBe(false)
    expect(sendsOnEnter(key({ key: 'a' }), true)).toBe(false)
  })

  test("Safari's committing Enter (keyCode 229, isComposing false) doesn't send", () => {
    expect(sendsOnEnter({ ...key({}), keyCode: 229 }, true)).toBe(false)
    expect(sendsOnEnter({ ...key({ metaKey: true }), keyCode: 229 }, false)).toBe(false)
    expect(sendsOnEnter({ ...key({}), keyCode: 13 }, true)).toBe(true)
  })
})

describe('drafts', () => {
  test('one draft per account, post and reply target, kept in memory', () => {
    const a = draftKey('u1', 'p1', null)
    const reply = draftKey('u1', 'p1', 'c1')
    const other = draftKey('u2', 'p1', null)
    expect(new Set([a, reply, other]).size).toBe(3)
    setDraft(a, 'hello')
    expect(getDraft(a)).toBe('hello')
    expect(getDraft(other)).toBe('')
    setDraft(a, '')
    expect(getDraft(a)).toBe('')
    setDraft(reply, 'later')
    clearDraft(reply)
    expect(getDraft(reply)).toBe('')
  })
})

describe('shownLikeCount', () => {
  test('swaps the server idea of your like for the one shown', () => {
    expect(shownLikeCount(3, false, true)).toBe(4)
    expect(shownLikeCount(3, true, false)).toBe(2)
    expect(shownLikeCount(3, true, true)).toBe(3)
    expect(shownLikeCount(0, true, false)).toBe(0)
  })
})

describe('uniqueComments', () => {
  test('keeps the first copy of a comment that moved between pages', () => {
    const rows = uniqueComments([view('a'), view('b'), view('a', { likes: 9 }), view('c')])
    expect(rows.map((row) => row.commentId)).toEqual(['a', 'b', 'c'])
    expect(rows[0].likes).toBe(0)
  })
})

describe('threadRows', () => {
  test('your new comments come first (after the pinned one), live when the server has them', () => {
    const server = [view('pin', { pinned: true }), view('x'), view('mine', { likes: 2 }), view('y')]
    const mine = [local('k2', 'pending', view('pending-1')), local('k1', 'posted', view('mine'))]
    const rows = threadRows(server, mine)
    expect(rows.map((row) => row.comment.commentId)).toEqual(['pin', 'pending-1', 'mine', 'x', 'y'])
    expect(rows.find((row) => row.comment.commentId === 'mine')?.comment.likes).toBe(2)
    expect(rows.find((row) => row.comment.commentId === 'pending-1')?.pending).toBe(true)
  })

  test('without a pinned comment, yours lead; duplicates from paging are dropped', () => {
    const rows = threadRows([view('x'), view('x'), view('y')], [local('k1', 'posted', view('mine'))])
    expect(rows.map((row) => row.comment.commentId)).toEqual(['mine', 'x', 'y'])
  })

  test('row keys stay stable from pending to posted', () => {
    const before = threadRows([], [local('k1', 'pending', view('pending-1'))])
    const after = threadRows([], [local('k1', 'posted', view('real'))])
    expect(before[0].key).toBe(after[0].key)
  })
})

describe('replyRows', () => {
  test('server replies in order, then yours that the server has not shown yet', () => {
    const rows = replyRows([view('r1'), view('r2')], [local('k1', 'posted', view('r2')), local('k2', 'pending', view('pending-2'))])
    expect(rows.map((row) => row.comment.commentId)).toEqual(['r1', 'r2', 'pending-2'])
  })
})

describe('labels', () => {
  test('comment counts', () => {
    expect(commentCountLabel(0)).toBe('Comment')
    expect(commentCountLabel(1)).toBe('1 comment')
    expect(commentCountLabel(1200)).toBe('1,200 comments')
  })

  test('replies toggle', () => {
    expect(repliesToggleLabel(1, false)).toBe('View 1 reply')
    expect(repliesToggleLabel(4, false)).toBe('View 4 replies')
    expect(repliesToggleLabel(4, true)).toBe('Hide replies')
  })

  test('like button', () => {
    expect(likeButtonLabel(false, 0)).toBe('Like comment')
    expect(likeButtonLabel(true, 3)).toBe('Unlike comment, 3 likes')
    expect(likeButtonLabel(false, 1)).toBe('Like comment, 1 like')
  })

  test('replying to a reply starts with its author, once', () => {
    expect(replyPrefill('', 'ana', 'me')).toBe('@ana ')
    expect(replyPrefill('already typing', 'ana', 'me')).toBe('already typing')
    expect(replyPrefill('', 'me', 'me')).toBe('')
    expect(replyPrefill('', null, 'me')).toBe('')
  })
})

describe('settleLocal', () => {
  test('marks yours seen once the server shows it, and forgets it when it then goes', () => {
    const mine = [local('k1', 'posted', view('a')), local('k2', 'pending', view('local-2')), local('k3', 'posted', view('b'))]
    const seen = settleLocal(mine, [view('a'), view('x')], 'new')
    expect(seen.map((entry) => [entry.key, entry.seenIn ?? null])).toEqual([
      ['k1', 'new'],
      ['k2', null],
      ['k3', null],
    ])
    // The post author deleted "a": gone from the server, so it goes from yours too. "b"
    // was never seen (not loaded yet), so it stays; pending entries always stay.
    const after = settleLocal(seen, [view('x')], 'new')
    expect(after.map((entry) => entry.key)).toEqual(['k2', 'k3'])
  })

  test('only a sighting in the same list counts (a sort switch starts over)', () => {
    const seen = settleLocal([local('k1', 'posted', view('a'))], [view('a')], 'new')
    const otherSort = settleLocal(seen, [], 'top')
    expect(otherSort.map((entry) => entry.key)).toEqual(['k1'])
  })

  test('returns the same array when nothing changed', () => {
    const mine = [local('k1', 'posted', view('a'))]
    const seen = settleLocal(mine, [view('a')], 'new')
    expect(settleLocal(seen, [view('a')], 'new')).toBe(seen)
    expect(settleLocal(mine, [view('z')], 'new')).toBe(mine)
  })
})
