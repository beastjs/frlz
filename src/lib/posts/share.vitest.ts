import { describe, expect, test } from 'vitest'
import { shareAccessNote, shareTargets, shareUrl } from './share'

const post = (visibility: 'public' | 'followers' | 'private', author: { isPrivate?: boolean; isSelf?: boolean } = {}) => ({
  visibility,
  author: { username: 'ana', isPrivate: false, isSelf: false, ...author },
})

describe('sharing a post', () => {
  test('the link is the post page on this site', () => {
    expect(shareUrl('https://super-crush.example', 'abc123')).toBe('https://super-crush.example/p/abc123')
  })

  test('X and Facebook get the link encoded', () => {
    expect(shareTargets('https://super-crush.example/p/abc123')).toEqual([
      { name: 'X', icon: 'x-logo', href: 'https://x.com/intent/post?url=https%3A%2F%2Fsuper-crush.example%2Fp%2Fabc123' },
      { name: 'Facebook', icon: 'facebook', href: 'https://www.facebook.com/sharer/sharer.php?u=https%3A%2F%2Fsuper-crush.example%2Fp%2Fabc123' },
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
})
