// Following on screen. The server decides who follows whom and who may see what
// (`follows.relationship`); these pick what the Follow button and counts show, including
// the guess shown while a press is on its way to the server.
import type { RelationshipState } from '../../../convex/follows/types'
import { buildPath } from '../router'

export type FollowButtonKind = 'follow' | 'requested' | 'following'

export interface FollowButtonView {
  kind: FollowButtonKind
  label: string
}

/** What the Follow button shows, or null where there is none (your profile, a block). */
export function followButtonView(state: RelationshipState): FollowButtonView | null {
  switch (state) {
    case 'none':
      return { kind: 'follow', label: 'Follow' }
    case 'follows_you':
      return { kind: 'follow', label: 'Follow back' }
    case 'requested':
      return { kind: 'requested', label: 'Requested' }
    case 'following':
    case 'mutual':
      return { kind: 'following', label: 'Following' }
    case 'self':
    case 'blocked':
      return null
  }
}

export type FollowAction = 'follow' | 'unfollow' | 'cancel'

/** The mutation a press on the button runs. */
export function pressAction(state: RelationshipState): FollowAction | null {
  const view = followButtonView(state)
  if (view === null) return null
  if (view.kind === 'follow') return 'follow'
  if (view.kind === 'following') return 'unfollow'
  return 'cancel'
}

/** The relationship a press leads to, shown at once and replaced by the server's answer. */
export function afterPress(state: RelationshipState, isPrivate: boolean): RelationshipState {
  switch (pressAction(state)) {
    case 'follow':
      if (isPrivate) return 'requested'
      return state === 'follows_you' ? 'mutual' : 'following'
    case 'unfollow':
      return state === 'mutual' ? 'follows_you' : 'none'
    case 'cancel':
      return 'none'
    case null:
      return state
  }
}

/** Unfollowing a private account asks first: getting back in takes a new request. */
export function needsUnfollowConfirm(state: RelationshipState, isPrivate: boolean): boolean {
  return isPrivate && pressAction(state) === 'unfollow'
}

/** The confirm dialog before unfollowing a private account. */
export function unfollowCopy(username: string): { title: string; description: string; confirmLabel: string } {
  const handle = `@${username}`
  return {
    title: `Unfollow ${handle}?`,
    description: `${handle}'s account is private: you'll stop seeing their posts, lives and replays, and following again takes a new request they have to accept.`,
    confirmLabel: 'Unfollow',
  }
}

/** Message access requires an approved, outgoing follow (not a pending or incoming one). */
export const isFollowingState = (state: RelationshipState | undefined) => state === 'following' || state === 'mutual'

/** How much the profile's follower count moves going from `from` to `to`. */
export function followerDelta(from: RelationshipState, to: RelationshipState): number {
  return Number(isFollowingState(to)) - Number(isFollowingState(from))
}

/** The "Follows you" badge. */
export function followsYou(state: RelationshipState): boolean {
  return state === 'follows_you' || state === 'mutual'
}

const FULL = new Intl.NumberFormat('en-US')
const COMPACT = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 })

/** A follower or following count: in full below 10,000, then 12.3K, 1.2M. */
export function countLabel(count: number): string {
  return count < 10_000 ? FULL.format(count) : COMPACT.format(count)
}

/** The word after a count: "1 Follower", "2 Followers" (plural while it loads). */
export function countNoun(count: number | undefined, singular: string, plural: string): string {
  return count === 1 ? singular : plural
}

export type FollowsList = 'followers' | 'following'

export const FOLLOWERS_ROUTE = '/u/:username/followers'
export const FOLLOWING_ROUTE = '/u/:username/following'
export const REQUESTS_PATH = '/requests'

export function followsPath(username: string, list: FollowsList): string {
  return buildPath(list === 'followers' ? FOLLOWERS_ROUTE : FOLLOWING_ROUTE, { username })
}
