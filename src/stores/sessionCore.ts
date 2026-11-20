// The session state machine, independent of Firebase and Convex so it is unit-tested
// with fakes. src/stores/session.ts wires the real dependencies.
import { createStore, type StoreApi } from 'zustand/vanilla'
import type { MeResult } from '../../convex/users'
import type { SessionStatus } from '../lib/auth/guard'

export type { MeResult, SessionStatus }

export interface SessionState {
  status: SessionStatus
  me: MeResult | null
}

export interface SessionDeps {
  /** Firebase auth state changes (fires once Firebase knows, then on sign-in/out). */
  subscribeToAuthState(onChange: () => void): () => void
  /** The signed-in Firebase user's uid, or null. */
  currentUid(): string | null
  /** Hand Convex the Firebase ID token fetcher. */
  connect(): void
  /** Drop the Convex auth token. */
  disconnect(): void
  /** `users.ensureCurrent`. */
  ensureCurrent(): Promise<unknown>
  /** Subscribe to `users.me`; returns the unsubscribe function. */
  watchMe(onResult: (me: MeResult) => void, onError: (error: Error) => void): () => void
  /** Firebase sign-out. */
  signOut(): Promise<void>
  /** Tell the user (toast). */
  onError(error: unknown): void
}

/** `ready` once the account exists. Task 4 adds `needsUsername` while `me.profile` is null. */
export function statusFor(_me: NonNullable<MeResult>): SessionStatus {
  return 'ready'
}

export interface Session {
  store: StoreApi<SessionState>
  /** Start following Firebase; returns stop. */
  start(): () => void
}

export function createSession(deps: SessionDeps): Session {
  const store = createStore<SessionState>()(() => ({ status: 'loading', me: null }))

  // `undefined` until Firebase first reports. Each sign-in gets a new generation, so
  // late answers for an earlier account are dropped.
  let uid: string | null | undefined
  let generation = 0
  let stopMe: (() => void) | null = null

  const stopFollowingMe = () => {
    stopMe?.()
    stopMe = null
  }

  const signOutQuietly = () => {
    deps.signOut().catch(deps.onError)
  }

  const onAuthChange = () => {
    const next = deps.currentUid()
    if (next === uid) return
    uid = next
    const current = ++generation
    stopFollowingMe()

    if (next === null) {
      deps.disconnect()
      store.setState({ status: 'signedOut', me: null })
      return
    }

    store.setState({ status: 'loading', me: null })
    deps.connect()
    deps.ensureCurrent().then(
      () => {
        if (current !== generation) return
        stopMe = deps.watchMe(
          (me) => {
            if (current !== generation) return
            if (me === null) {
              // Signed in to Firebase but Convex has no live account (deleted, or the
              // token stopped verifying): end the Firebase session too.
              signOutQuietly()
              return
            }
            store.setState({ status: statusFor(me), me })
          },
          (error) => {
            if (current === generation) deps.onError(error)
          },
        )
      },
      (error: unknown) => {
        if (current !== generation) return
        deps.onError(error)
        signOutQuietly()
      },
    )
  }

  return {
    store,
    start() {
      const unsubscribe = deps.subscribeToAuthState(onAuthChange)
      return () => {
        unsubscribe()
        generation++
        stopFollowingMe()
      }
    },
  }
}
