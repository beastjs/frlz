import { describe, expect, test } from 'vitest'
import { canSharePrivately, shareAccessNote, shareTargets, shareUrl } from './share'
import { audienceLabel } from './visibility'

const post = (
  visibility: 'public' | 'followers' | 'private',
  author: { isPrivate?: boolean; isSelf?: boolean } = {}
) => ({
  visibility,
  author: { username: 'ana', isPrivate: false, isSelf: false, ...author }
})

describe('sharing a post', () => {
  test('the link is the post page on this site', () => {
    expect(shareUrl('https://super-crush.example', 'abc123')).toBe('https://super-crush.example/p/abc123')
  })

  test('X and Facebook get the link encoded', () => {
    expect(shareTargets('https://super-crush.example/p/abc123')).toEqual([
      {
        name: 'X',
        icon: 'x-logo',
        href: 'https://x.com/intent/post?url=https%3A%2F%2Fsuper-crush.example%2Fp%2Fabc123'
      },
      {
        name: 'Facebook',
        icon: 'facebook',
        href: 'https://www.facebook.com/sharer/sharer.php?u=https%3A%2F%2Fsuper-crush.example%2Fp%2Fabc123'
      }
    ])
  })

  test('says who can open the link when not everyone can', () => {
    expect(shareAccessNote(post('public'))).toBeNull()
    expect(shareAccessNote(post('followers'))).toBe("Only @ana's followers can open this link.")
    expect(shareAccessNote(post('followers', { isSelf: true }))).toBe('Only your followers can open this link.')
    expect(shareAccessNote(post('public', { isPrivate: true }))).toBe("Only @ana's followers can open this link.")
    expect(shareAccessNote(post('private', { isSelf: true }))).toBe('Only you can open this link.')
    expect(shareAccessNote(post('private'))).toBe('Only @ana can open this link.')
  })

  test('says so when an Only you post is shared', () => {
    const own = post('private', { isSelf: true })
    expect(shareAccessNote({ ...own, sharedWithCount: 0 })).toBe('Only you can open this link.')
    expect(shareAccessNote({ ...own, sharedWithCount: 1 })).toBe('Visible to Only you + 1 person')
    expect(shareAccessNote({ ...own, sharedWithCount: 3 })).toBe('Visible to Only you + 3 people')
    expect(shareAccessNote({ ...post('private'), sharedWithViewer: true })).toBe('Only people @ana')
  })

  test('the card says who an Only you post is for', () => {
    expect(audienceLabel(post('public'))).toBeNull()
    expect(audienceLabel(post('followers'))).toEqual({ label: 'Followers only', icon: 'users', shared: false })
    expect(audienceLabel({ ...post('private'), sharedWithCount: 0 })).toEqual({
      label: 'Only you',
      icon: 'lock',
      shared: false
    })
    expect(audienceLabel({ ...post('private'), sharedWithCount: 1 })).toEqual({
      label: 'Shared with 1 person',
      icon: 'lock',
      shared: true
    })
    expect(audienceLabel({ ...post('private'), sharedWithCount: 2 })).toEqual({
      label: 'Shared with 2 people',
      icon: 'lock',
      shared: true
    })
    expect(audienceLabel({ ...post('private'), sharedWithViewer: true })).toEqual({
      label: 'Shared with you',
      icon: 'lock',
      shared: true
    })
  })

  test('only your own published Only you post offers sharing with someone', () => {
    const own = { ...post('private', { isSelf: true }), status: 'published', type: 'image' } as const
    expect(canSharePrivately(own)).toBe(true)
    expect(canSharePrivately({ ...own, ...post('private') })).toBe(false)
    expect(canSharePrivately({ ...own, visibility: 'followers' })).toBe(false)
    expect(canSharePrivately({ ...own, status: 'processing' })).toBe(false)
    expect(canSharePrivately({ ...own, type: 'live_announcement' })).toBe(false)
  })
})
