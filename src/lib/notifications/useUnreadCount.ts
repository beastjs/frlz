// The unread count behind the bell, live. Every caller shares one subscription (same
// query, same args). Signed out it is 0 and nothing is subscribed. A failed read shows
// no badge rather than breaking the nav.
import { api } from '../../../convex/_generated/api'
import { isSignedIn } from '../auth/guard'
import { useQueryState } from '../convex/hooks'
import { useSession } from '@/stores/session'

export function useUnreadCount(): number {
  const { status } = useSession()
  const { value } = useQueryState(api.notifications.unreadCount, isSignedIn(status) ? {} : 'skip')
  return value ?? 0
}
