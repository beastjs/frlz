import { describe, expect, test } from 'vitest'
import {
  afterPress,
  countLabel,
  countNoun,
  followButtonView,
  followerDelta,
  followsYou,
  isFollowingState,
  followsPath,
  needsUnfollowConfirm,
  pressAction,
  unfollowCopy,
} from './follow'

describe('followButtonView', () => {
  test('maps each relationship to what the button shows', () => {
    expect(followButtonView('none')).toEqual({ kind: 'follow', label: 'Follow' })
    expect(followButtonView('follows_you')).toEqual({ kind: 'follow', label: 'Follow back' })
    expect(followButtonView('requested')).toEqual({ kind: 'requested', label: 'Requested' })
    expect(followButtonView('following')).toEqual({ kind: 'following', label: 'Following' })
    expect(followButtonView('mutual')).toEqual({ kind: 'following', label: 'Following' })
  })

  test('is hidden on your own profile and while blocked', () => {
    expect(followButtonView('self')).toBeNull()
    expect(followButtonView('blocked')).toBeNull()
  })
})

describe('pressAction', () => {
  test('follows, unfollows or cancels the request', () => {
    expect(pressAction('none')).toBe('follow')
    expect(pressAction('follows_you')).toBe('follow')
    expect(pressAction('following')).toBe('unfollow')
    expect(pressAction('mutual')).toBe('unfollow')
    expect(pressAction('requested')).toBe('cancel')
    expect(pressAction('self')).toBeNull()
    expect(pressAction('blocked')).toBeNull()
  })
})

describe('afterPress', () => {
  test('following a public account follows at once', () => {
    expect(afterPress('none', false)).toBe('following')
    expect(afterPress('follows_you', false)).toBe('mutual')
  })

  test('following a private account asks first', () => {
    expect(afterPress('none', true)).toBe('requested')
    expect(afterPress('follows_you', true)).toBe('requested')
  })

  test('unfollowing keeps whether they follow you', () => {
    expect(afterPress('following', true)).toBe('none')
    expect(afterPress('mutual', false)).toBe('follows_you')
  })

  test('cancelling a request goes back to none', () => {
    expect(afterPress('requested', true)).toBe('none')
  })

  test('changes nothing where there is no button', () => {
    expect(afterPress('self', false)).toBe('self')
    expect(afterPress('blocked', false)).toBe('blocked')
  })
})

describe('needsUnfollowConfirm', () => {
  test('asks only before unfollowing a private account', () => {
    expect(needsUnfollowConfirm('following', true)).toBe(true)
    expect(needsUnfollowConfirm('mutual', true)).toBe(true)
    expect(needsUnfollowConfirm('following', false)).toBe(false)
    expect(needsUnfollowConfirm('requested', true)).toBe(false)
    expect(needsUnfollowConfirm('none', true)).toBe(false)
  })
})

describe('isFollowingState', () => {
  test('only an approved outgoing follow enables messaging', () => {
    expect(isFollowingState('following')).toBe(true)
    expect(isFollowingState('mutual')).toBe(true)
    for (const state of [undefined, 'none', 'follows_you', 'requested', 'blocked', 'self'] as const) {
      expect(isFollowingState(state)).toBe(false)
    }
  })
})

describe('followerDelta', () => {
  test("is the change to the profile's follower count while a press is in flight", () => {
    expect(followerDelta('none', 'following')).toBe(1)
    expect(followerDelta('follows_you', 'mutual')).toBe(1)
    expect(followerDelta('mutual', 'follows_you')).toBe(-1)
    expect(followerDelta('following', 'none')).toBe(-1)
    expect(followerDelta('none', 'requested')).toBe(0)
    expect(followerDelta('following', 'following')).toBe(0)
  })
})

describe('followsYou', () => {
  test('is true when they follow you', () => {
    expect(followsYou('follows_you')).toBe(true)
    expect(followsYou('mutual')).toBe(true)
    expect(followsYou('following')).toBe(false)
    expect(followsYou('none')).toBe(false)
  })
})

describe('countLabel', () => {
  test('writes small counts in full and large ones compactly', () => {
    expect(countLabel(0)).toBe('0')
    expect(countLabel(9_999)).toBe('9,999')
    expect(countLabel(12_345)).toBe('12.3K')
    expect(countLabel(1_200_000)).toBe('1.2M')
  })
})

describe('followsPath', () => {
  test('is the followers or following list of a profile', () => {
    expect(followsPath('ana', 'followers')).toBe('/u/ana/followers')
    expect(followsPath('Ana_1', 'following')).toBe('/u/Ana_1/following')
  })
})

describe('unfollowCopy', () => {
  test('warns that following again takes a new request', () => {
    expect(unfollowCopy('ben')).toEqual({
      title: 'Unfollow @ben?',
      description: "@ben's account is private: you'll stop seeing their posts, lives and replays, and following again takes a new request they have to accept.",
      confirmLabel: 'Unfollow',
    })
  })
})

describe('countNoun', () => {
  test('is singular for exactly one', () => {
    expect(countNoun(1, 'Follower', 'Followers')).toBe('Follower')
    expect(countNoun(0, 'Follower', 'Followers')).toBe('Followers')
    expect(countNoun(2, 'Post', 'Posts')).toBe('Posts')
    expect(countNoun(undefined, 'Follower', 'Followers')).toBe('Followers')
  })
})
