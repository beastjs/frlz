import { describe, expect, test } from 'vitest'
import { actionTarget, repostAvailability, repostButtonLabel, repostLabel, shownRepostCount } from './reposts'

const post = (overrides: Record<string, unknown> = {}) =>
  ({ postId: 'p1', visibility: 'public', author: { isPrivate: false, displayName: 'Ana', isSelf: false }, ...overrides }) as never

describe('repostAvailability', () => {
  test('a public post on a public account can be reposted, your own too', () => {
    expect(repostAvailability(post())).toEqual({ allowed: true, reason: null })
    expect(repostAvailability(post({ author: { isPrivate: false, isSelf: true } }))).toEqual({ allowed: true, reason: null })
  })

  test('followers-only, private and private-account posts can not', () => {
    expect(repostAvailability(post({ visibility: 'followers' }))).toEqual({ allowed: false, reason: 'Only public posts can be reposted' })
    expect(repostAvailability(post({ visibility: 'private' })).allowed).toBe(false)
    expect(repostAvailability(post({ author: { isPrivate: true } })).allowed).toBe(false)
  })
})

describe('actionTarget', () => {
  test('a repost card acts on its original; anything else on itself', () => {
    const original = post({ postId: 'orig' })
    expect(actionTarget(post({ repostOf: original }))).toBe(original)
    expect(actionTarget(post({ repostOf: null }))).toBeNull()
    const plain = post()
    expect(actionTarget(plain)).toBe(plain)
  })
})

describe('shownRepostCount', () => {
  test('swaps the server idea of your repost for the one shown', () => {
    expect(shownRepostCount(2, false, true)).toBe(3)
    expect(shownRepostCount(2, true, false)).toBe(1)
    expect(shownRepostCount(0, true, false)).toBe(0)
  })
})

describe('labels', () => {
  test('the reposter line and the button', () => {
    expect(repostLabel('Ben', false)).toBe('Ben reposted')
    expect(repostLabel('Ben', true)).toBe('You reposted')
    expect(repostButtonLabel(false, 0)).toBe('Repost')
    expect(repostButtonLabel(false, 1)).toBe('Repost, 1 repost')
    expect(repostButtonLabel(true, 4)).toBe('Undo repost, 4 reposts')
  })
})
