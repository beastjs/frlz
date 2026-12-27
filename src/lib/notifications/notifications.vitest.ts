import { describe, expect, test } from 'vitest'
import type { Id } from '../../../convex/_generated/dataModel'
import type { NotificationView } from '../../../convex/notifications/types'
import {
  NOTIFICATIONS_PATH,
  NOTIFICATION_SETTINGS_PATH,
  PREFERENCE_ROWS,
  badgeLabel,
  bellLabel,
  groupByDay,
  isHighlighted,
  navItemLabel,
  notificationAction,
  notificationHref,
  notificationIcon,
} from './notifications'

const TZ = 'UTC'
const NOW = Date.parse('2026-11-27T15:00:00.000Z')
const HOUR = 3_600_000
const DAY = 24 * HOUR

function view(overrides: Partial<NotificationView> = {}): NotificationView {
  return {
    notificationId: 'n1' as Id<'notifications'>,
    type: 'follow',
    createdAt: NOW,
    readAt: null,
    actor: {
      userId: 'u1' as Id<'users'>,
      username: 'ben',
      displayName: 'Ben',
      avatarUrl: null,
      coverUrl: null,
      isPrivate: false,
      verified: false,
      isSelf: false,
    },
    postId: null,
    commentId: null,
    sessionId: null,
    reply: false,
    snippet: null,
    ...overrides,
  }
}

describe('badge', () => {
  test('badgeLabel shows the count, 99+ from the cap, nothing at zero', () => {
    expect(badgeLabel(0)).toBeNull()
    expect(badgeLabel(1)).toBe('1')
    expect(badgeLabel(99)).toBe('99')
    expect(badgeLabel(100)).toBe('99+')
  })

  test('bellLabel names the unread count', () => {
    expect(bellLabel(0)).toBe('Notifications')
    expect(bellLabel(3)).toBe('Notifications, 3 unread')
    expect(bellLabel(100)).toBe('Notifications, 99+ unread')
  })

  test('navItemLabel only changes the notifications item', () => {
    expect(navItemLabel({ path: NOTIFICATIONS_PATH, label: 'Notifications' }, 4)).toBe('Notifications, 4 unread')
    expect(navItemLabel({ path: '/explore', label: 'Explore' }, 4)).toBe('Explore')
  })
})

describe('copy and links', () => {
  const post = 'p1' as Id<'posts'>
  const session = 's1' as Id<'live_stream_sessions'>
  const comment = 'c1' as Id<'comments'>

  test('each type reads as what happened', () => {
    expect(notificationAction(view({ type: 'follow' }))).toBe('followed you')
    expect(notificationAction(view({ type: 'follow_request' }))).toBe('asked to follow you')
    expect(notificationAction(view({ type: 'follow_accepted' }))).toBe('accepted your follow request')
    expect(notificationAction(view({ type: 'like', postId: post }))).toBe('reacted to your post')
    expect(notificationAction(view({ type: 'comment', postId: post, commentId: comment }))).toBe('commented on your post')
    expect(notificationAction(view({ type: 'comment', postId: post, commentId: comment, reply: true }))).toBe('replied to your comment')
    expect(notificationAction(view({ type: 'mention', postId: post }))).toBe('mentioned you in a post')
    expect(notificationAction(view({ type: 'mention', postId: post, commentId: comment }))).toBe('mentioned you in a comment')
    expect(notificationAction(view({ type: 'repost', postId: post }))).toBe('reposted your post')
    expect(notificationAction(view({ type: 'live_started', sessionId: session }))).toBe('went live')
    expect(notificationAction(view({ type: 'post_share', postId: post }))).toBe('shared a private post with you')
  })

  test('each type links to the right place', () => {
    expect(notificationHref(view({ type: 'follow' }))).toBe('/u/ben')
    expect(notificationHref(view({ type: 'follow_accepted' }))).toBe('/u/ben')
    expect(notificationHref(view({ type: 'follow_request' }))).toBe('/requests')
    expect(notificationHref(view({ type: 'like', postId: post }))).toBe('/p/p1')
    expect(notificationHref(view({ type: 'comment', postId: post, commentId: comment }))).toBe('/p/p1')
    expect(notificationHref(view({ type: 'mention', postId: post, commentId: comment }))).toBe('/p/p1')
    expect(notificationHref(view({ type: 'repost', postId: post }))).toBe('/p/p1')
    expect(notificationHref(view({ type: 'live_started', sessionId: session }))).toBe('/live/s1')
    expect(notificationHref(view({ type: 'post_share', postId: post }))).toBe('/p/p1')
  })

  test('every type has an icon and a settings row', () => {
    const types = PREFERENCE_ROWS.map((row) => row.type)
    expect(types).toHaveLength(9)
    for (const type of types) expect(notificationIcon(type)).toBeTruthy()
    expect(NOTIFICATION_SETTINGS_PATH).toBe('/settings/notifications')
  })
})

describe('groupByDay', () => {
  test('groups newest first under Today, Yesterday, a weekday, then a date', () => {
    const items = [
      view({ notificationId: 'a' as Id<'notifications'>, createdAt: NOW - HOUR }),
      view({ notificationId: 'b' as Id<'notifications'>, createdAt: NOW - 2 * HOUR }),
      view({ notificationId: 'c' as Id<'notifications'>, createdAt: NOW - DAY }),
      view({ notificationId: 'd' as Id<'notifications'>, createdAt: NOW - 3 * DAY }),
      view({ notificationId: 'e' as Id<'notifications'>, createdAt: NOW - 20 * DAY }),
      view({ notificationId: 'f' as Id<'notifications'>, createdAt: Date.parse('2025-12-30T10:00:00.000Z') }),
    ]
    const groups = groupByDay(items, NOW, TZ)
    expect(groups.map((group) => [group.label, group.items.map((item) => item.notificationId)])).toEqual([
      ['Today', ['a', 'b']],
      ['Yesterday', ['c']],
      ['Tuesday', ['d']],
      ['Nov 7', ['e']],
      ['Dec 30, 2025', ['f']],
    ])
    expect(new Set(groups.map((group) => group.key)).size).toBe(groups.length)
  })

  test('days follow the time zone, not UTC', () => {
    // 01:00 UTC on the 27th is still the 26th in New York.
    const late = Date.parse('2026-11-27T01:00:00.000Z')
    const [group] = groupByDay([view({ createdAt: late })], NOW, 'America/New_York')
    expect(group!.label).toBe('Yesterday')
  })

  test('an empty list has no groups', () => {
    expect(groupByDay([], NOW, TZ)).toEqual([])
  })
})

describe('isHighlighted', () => {
  test('unread, or marked read by this visit', () => {
    expect(isHighlighted(view({ readAt: null }), null)).toBe(true)
    expect(isHighlighted(view({ readAt: 500 }), null)).toBe(false)
    expect(isHighlighted(view({ readAt: 500 }), 500)).toBe(true)
    expect(isHighlighted(view({ readAt: 400 }), 500)).toBe(false)
  })
})
