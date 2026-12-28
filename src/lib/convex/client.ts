// The app's one Convex connection. The session store (src/stores/session.ts) attaches
// the Firebase ID token on sign-in and clears it on sign-out; nothing else touches auth.
import { ConvexClient } from 'convex/browser'
import { auth } from '@/lib/firebase'

const url: string | undefined = import.meta.env.PUBLIC_CONVEX_URL
if (!url) throw new Error('PUBLIC_CONVEX_URL is not set. Copy CONVEX_URL from .env.local into .env (see .env.example).')

export const convex = new ConvexClient(url)
let authGeneration = 0

/**
 * Sends the signed-in Firebase user's ID token with every Convex request. Firebase caches
 * the token and refreshes it; Convex asks for a forced refresh when the server rejects one.
 */
export function connectConvexAuth(): void {
  const generation = ++authGeneration
  const uid = auth?.currentUser?.uid
  // A direct account switch can skip the signed-out state.
  if (convex.client.hasAuth()) convex.client.clearAuth()
  convex.setAuth(async ({ forceRefreshToken }) => {
    const user = auth?.currentUser
    if (!user || user.uid !== uid || generation !== authGeneration) return null
    const token = await user.getIdToken(forceRefreshToken).catch(() => null)
    return generation === authGeneration && auth?.currentUser === user && user.uid === uid ? token : null
  })
}

/** Back to anonymous requests (sign-out). */
export function disconnectConvexAuth(): void {
  authGeneration++
  // clearAuth sends None but leaves pending SDK refreshes valid. Replace the
  // fetcher afterwards, since setAuth pauses the socket and would suppress None.
  convex.client.clearAuth()
  convex.setAuth(async () => null)
}
