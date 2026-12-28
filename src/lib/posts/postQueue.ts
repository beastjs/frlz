// The app's outbox (outbox.ts), connected: posts go to Convex, follow the signed-in
// account, say so when they are out, and make the browser ask before the tab closes.
import { useSyncExternalStore } from 'octane'
import { api } from '../../../convex/_generated/api'
import { convex } from '@/lib/convex/client'
import { toast } from '@/lib/toast'
import { sessionStore } from '@/stores/session'
import { createOutbox, type OutboxItem } from './outbox'
import { postPath } from './paths'

export const postQueue = createOutbox({
  create: (args) => convex.mutation(api.posts.create, args),
  session: () => {
    const { status, me } = sessionStore.getState()
    return { status, userId: me?.user._id ?? null }
  },
  onPosted: (postId, type) =>
    toast.success(type === 'video' ? 'Posted. Your video is processing.' : 'Posted', undefined, { label: 'View', href: postPath(postId) }),
})

sessionStore.subscribe(postQueue.sessionChanged)

// Closing or reloading the tab loses the files, so the browser asks first. Listening only
// while a post is on its way keeps the page eligible for the back/forward cache.
const warn = (event: BeforeUnloadEvent) => event.preventDefault()
postQueue.store.subscribe(({ items }) => {
  if (items.length > 0) window.addEventListener('beforeunload', warn)
  else window.removeEventListener('beforeunload', warn)
})

/** Posts on their way, oldest first. */
export function usePostQueue(): OutboxItem[] {
  const { store } = postQueue
  return useSyncExternalStore(store.subscribe, store.getState, store.getState).items
}
