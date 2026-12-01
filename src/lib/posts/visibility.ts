// The three audiences a post can have, as the Composer and the edit dialog offer them.
import type { PostVisibility } from '../../../convex/lib/validators'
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

/** What a card says about a post that isn't for everyone (null for public). */
export function audienceLabel(visibility: PostVisibility): { label: string; icon: IconName } | null {
  if (visibility === 'followers') return { label: 'Followers only', icon: 'users' }
  if (visibility === 'private') return { label: 'Only you', icon: 'lock' }
  return null
}
