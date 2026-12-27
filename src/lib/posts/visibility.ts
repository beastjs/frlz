// The three audiences a post can have, as the Composer and the edit dialog offer them.
import type { PostVisibility } from '../../../convex/lib/validators'
import type { PostView } from '../../../convex/posts/types'
import type { IconName } from '../icons/icons'

export interface VisibilityOption {
  value: PostVisibility
  label: string
  icon: IconName
}

export const VISIBILITY_OPTIONS: readonly VisibilityOption[] = [
  { value: 'public', label: 'Everyone', icon: 'globe' },
  { value: 'followers', label: 'Followers', icon: 'users' },
  { value: 'private', label: 'Only you', icon: 'lock' },
]

/** "1 person", "3 people". */
export function peopleCount(count: number): string {
  return count === 1 ? '1 person' : `${count} people`
}

export interface AudienceLabel {
  label: string
  icon: IconName
  /** An "Only you" post that is shared with someone. */
  shared: boolean
}

/** What a card says about a post that isn't for everyone (null for public). */
export function audienceLabel(post: Pick<PostView, 'visibility' | 'sharedWithCount' | 'sharedWithViewer'>): AudienceLabel | null {
  if (post.visibility === 'followers') return { label: 'Followers only', icon: 'users', shared: false }
  if (post.visibility !== 'private') return null
  if (post.sharedWithViewer) return { label: 'Shared with you', icon: 'lock', shared: true }
  if (post.sharedWithCount) return { label: `Shared with ${peopleCount(post.sharedWithCount)}`, icon: 'lock', shared: true }
  return { label: 'Only you', icon: 'lock', shared: false }
}
