// Who is signed in, for the whole app. Firebase proves identity; Convex holds the
// account (`users.ensureCurrent` on sign-in, then live `users.me`). Components read it
// with `useSession()`; main.ts calls `startSession()` once.
import { useSyncExternalStore } from 'octane'
import { api } from '../../convex/_generated/api'
import { getRedirectResult } from 'firebase/auth'
import { finishRedirectSignIn } from '@/lib/auth/redirectResult'
import { connectConvexAuth, convex, disconnectConvexAuth } from '@/lib/convex/client'
import { auth, getCurrentUser, subscribeToAuthState } from '@/lib/firebase'
import { rememberAccount } from '@/lib/firebase/accounts'
import { signInWithGoogle as firebaseGoogleSignIn, signOutUser } from '@/lib/firebase/auth'
import { toast } from '@/lib/toast'
import { followViewer } from './viewer'
import { createSession, type SessionState } from './sessionCore'

export type { MeResult, SessionState, SessionStatus } from './sessionCore'

const session = createSession({
  subscribeToAuthState,
  currentUid: () => getCurrentUser()?.uid ?? null,
  connect: connectConvexAuth,
  disconnect: disconnectConvexAuth,
  ensureCurrent: () => convex.mutation(api.users.ensureCurrent, {}),
  watchMe: (onResult, onError) => convex.onUpdate(api.users.me, {}, onResult, onError),
  signOut: signOutUser,
  onError: (error) => {
    console.error('Session error', error)
    toast.error(error)
  },
  log: (error) => console.error('Session error', error),
})

/** The vanilla store, for code outside components. */
export const sessionStore = session.store

export const viewerStore = followViewer(sessionStore)

/** Null until the Firebase and Convex accounts agree, or sign-out has cleared auth. */
export function useViewer() {
  return useSyncExternalStore(viewerStore.subscribe, viewerStore.getState, viewerStore.getInitialState)
}

let started = false

/** Begin following Firebase auth. Idempotent. */
export function startSession(): void {
  if (started) return
  started = true
  // Finishes a Google redirect sign-in (in-app browsers that block popups). This is the
  // generated consumeRedirectResult() without its catch-all, so failures (for example
  // auth/account-exists-with-different-credential) reach the user.
  const firebaseAuth = auth
  if (firebaseAuth !== null) {
    void finishRedirectSignIn(
      async () => {
        const credential = await getRedirectResult(firebaseAuth)
        if (credential) rememberAccount(credential.user)
      },
      (message) => toast.failure("Couldn't sign you in", message),
    )
  }
  session.start()
}

/** `{ status, uid, me }`, re-rendering on every change. */
export function useSession(): SessionState {
  return useSyncExternalStore(sessionStore.subscribe, sessionStore.getState, sessionStore.getState)
}

/** Google popup (redirect in in-app browsers). The session follows via Firebase's auth state. */
export async function signInWithGoogle(): Promise<void> {
  await firebaseGoogleSignIn()
}

/** From the `error` state: load the account again. */
export function retrySession(): void {
  session.retry()
}

export async function signOut(): Promise<void> {
  await signOutUser()
}
