// What the bell, /notifications and its settings show. Pure, so it is tested on its own;
// no base-ui here. Notifications are written and checked on the server
// (convex/notifications/*); this only words them, links them and groups them.
import type { NotificationView } from '../../../convex/notifications/types'
import { NOTIFICATION_TYPES, type NotificationType } from '../../../convex/lib/validators'
import type { IconName } from '../icons/icons'
import { REQUESTS_PATH } from '../graph/follow'
import { watchPath } from '../live/status'
import { postPath } from '../posts/paths'
import { profilePath } from '../profile/paths'

export const NOTIFICATIONS_PATH = '/notifications'
export { NOTIFICATION_SETTINGS_PATH } from '../settings/paths'

/** The server counts unread notifications up to this (convex/notifications.ts UNREAD_CAP). */
export const UNREAD_CAP = 100

/** What the badge says: the count, "99+" from the cap, or null for no badge. */
export function badgeLabel(count: number): string | null {
  if (count <= 0) return null
  return count >= UNREAD_CAP ? '99+' : String(count)
}

/** The bell's accessible name: "Notifications, 3 unread". */
export function bellLabel(count: number): string {
  const badge = badgeLabel(count)
  return badge === null ? 'Notifications' : `Notifications, ${badge} unread`
}

/** A nav item's accessible name: the bell's carries the unread count. */
export function navItemLabel(item: { path: string; label: string }, unread: number): string {
  return item.path === NOTIFICATIONS_PATH ? bellLabel(unread) : item.label
}

/** What the actor did, after their name: "Ben replied to your comment". */
export function notificationAction(view: Pick<NotificationView, 'type' | 'reply' | 'commentId'>): string {
  switch (view.type) {
    case 'follow':
      return 'followed you'
    case 'follow_request':
      return 'asked to follow you'
    case 'follow_accepted':
      return 'accepted your follow request'
    case 'like':
      // Any of the six reactions.
      return 'reacted to your post'
    case 'comment':
      return view.reply ? 'replied to your comment' : 'commented on your post'
    case 'mention':
      return view.commentId === null ? 'mentioned you in a post' : 'mentioned you in a comment'
    case 'repost':
      return 'reposted your post'
    case 'live_started':
      return 'went live'
    case 'post_share':
      return 'shared a private post with you'
  }
}

/** Where tapping it goes. */
export function notificationHref(view: Pick<NotificationView, 'type' | 'actor' | 'postId' | 'sessionId'>): string {
  if (view.type === 'follow_request') return REQUESTS_PATH
  if (view.sessionId !== null) return watchPath(view.sessionId)
  if (view.postId !== null) return postPath(view.postId)
  return profilePath(view.actor.username)
}

const ICONS = {
  follow: 'user',
  follow_request: 'user',
  follow_accepted: 'check',
  like: 'heart',
  comment: 'message-circle',
  mention: 'message-circle',
  repost: 'repeat-2',
  live_started: 'broadcast',
  post_share: 'lock',
} as const satisfies Record<NotificationType, IconName>

export function notificationIcon(type: NotificationType): IconName {
  return ICONS[type]
}

const PREFERENCE_COPY = {
  follow: { title: 'New followers', hint: 'Someone follows you' },
  follow_request: { title: 'Follow requests', hint: 'Someone asks to follow your private account' },
  follow_accepted: { title: 'Accepted requests', hint: 'A private account accepts your request' },
  like: { title: 'Reactions', hint: 'Someone reacts to your post' },
  comment: { title: 'Comments and replies', hint: 'On your posts, and answers to your comments' },
  mention: { title: 'Mentions', hint: 'Someone @mentions you in a post or comment' },
  repost: { title: 'Reposts', hint: 'Someone reposts your post' },
  live_started: { title: 'Live broadcasts', hint: 'Someone you follow goes live' },
  post_share: { title: 'Private posts', hint: 'Someone shares an “Only you” post with you' },
} as const satisfies Record<NotificationType, { title: string; hint: string }>

/** The notification settings, in display order. */
export const PREFERENCE_ROWS: readonly { type: NotificationType; title: string; hint: string }[] = NOTIFICATION_TYPES.map((type) => ({
  type,
  ...PREFERENCE_COPY[type],
}))

export interface DayGroup<T> {
  /** The calendar day, `YYYY-MM-DD` in the time zone. */
  key: string
  /** Today, Yesterday, a weekday within the week, then `Mar 4` (`Mar 4, 2025` in another year). */
  label: string
  items: T[]
}

function dayKey(at: number, timeZone?: string): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(at)
}

/** Whole calendar days from `a` to `b` (both `YYYY-MM-DD`). */
function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)
}

function dayLabel(at: number, now: number, timeZone?: string): string {
  const days = daysBetween(dayKey(at, timeZone), dayKey(now, timeZone))
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 7) return new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone }).format(at)
  const year = (when: number) => new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone }).format(when)
  const sameYear = year(at) === year(now)
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }), timeZone }).format(at)
}

/**
 * `items` (newest first) cut into calendar days in `timeZone` (the browser's when
 * omitted; tests pass one). Order is kept.
 */
export function groupByDay<T extends { createdAt: number }>(items: readonly T[], now: number, timeZone?: string): DayGroup<T>[] {
  const groups: DayGroup<T>[] = []
  for (const item of items) {
    const key = dayKey(item.createdAt, timeZone)
    const last = groups.at(-1)
    if (last !== undefined && last.key === key) last.items.push(item)
    else groups.push({ key, label: dayLabel(item.createdAt, now, timeZone), items: [item] })
  }
  return groups
}

/**
 * Whether a row shows as new on this visit: still unread, or marked read by this visit's
 * markAllRead (`markedAt`, null until it answers), so opening the page doesn't wipe the
 * highlight you came to see.
 */
export function isHighlighted(view: Pick<NotificationView, 'readAt'>, markedAt: number | null): boolean {
  return view.readAt === null || (markedAt !== null && view.readAt === markedAt)
}
