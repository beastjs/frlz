// The app's one Convex connection. The session store (src/stores/session.ts) attaches
// the Firebase ID token on sign-in and clears it on sign-out; nothing else touches auth.
import { ConvexClient } from 'convex/browser'
import { auth } from '@/lib/firebase'

const url: string | undefined = import.meta.env.PUBLIC_CONVEX_URL
if (!url) throw new Error('PUBLIC_CONVEX_URL is not set. Copy CONVEX_URL from .env.local into .env (see .env.example).')

export const convex = new ConvexClient(url)

/**
 * Sends the signed-in Firebase user's ID token with every Convex request. Firebase caches
 * the token and refreshes it; Convex asks for a forced refresh when the server rejects one.
 */
export function connectConvexAuth(): void {
  convex.setAuth(async ({ forceRefreshToken }) => (await auth?.currentUser?.getIdToken(forceRefreshToken)) ?? null)
}

/** Back to anonymous requests (sign-out). */
export function disconnectConvexAuth(): void {
  convex.client.clearAuth()
}
