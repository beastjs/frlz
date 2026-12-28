// The session state machine, independent of Firebase and Convex so it is unit-tested
// with fakes. src/stores/session.ts wires the real dependencies.
import { createStore, type StoreApi } from 'zustand/vanilla'
import type { MeResult } from '../../convex/users'
import type { SessionStatus } from '../lib/auth/guard'
import { errorCodeOf } from '../lib/errors'

export type { MeResult, SessionStatus }

export interface SessionState {
  status: SessionStatus
  /** The Firebase account being signed in, known before its Convex account (`me`) has loaded. Null when signed out. */
  uid: string | null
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
  /** Record an error the UI already shows another way (console). */
  log(error: unknown): void
}

/** Waits between `ensureCurrent` retries after a transient failure; then the error state. */
export const ENSURE_RETRY_DELAYS_MS: readonly number[] = [1_000, 3_000, 10_000]

/** Suspended accounts can browse even when they have no username yet. */
export function statusFor(me: NonNullable<MeResult>): SessionStatus {
  return me.profile === null && me.user.status !== 'suspended' ? 'needsUsername' : 'ready'
}

export interface Session {
  store: StoreApi<SessionState>
  /** Start following Firebase; returns stop. */
  start(): () => void
  /** From the `error` state: load the account again. Otherwise does nothing. */
  retry(): void
}

export function createSession(deps: SessionDeps): Session {
  const store = createStore<SessionState>()(() => ({ status: 'loading', uid: null, me: null }))

  // `undefined` until Firebase first reports. Each sign-in (and each retry) gets a new
  // generation, so late answers for an earlier attempt are dropped.
  let uid: string | null | undefined
  let generation = 0
  let stopMe: (() => void) | null = null
  let retryTimer: ReturnType<typeof setTimeout> | null = null

  const cancelPending = () => {
    stopMe?.()
    stopMe = null
    if (retryTimer !== null) clearTimeout(retryTimer)
    retryTimer = null
  }

  const signOutQuietly = () => {
    deps.signOut().catch(deps.onError)
  }

  const followMe = (current: number) => {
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
        if (current !== generation) return
        // Before the first answer there is nothing to show: offer Retry and Sign out
        // instead of loading forever. Afterwards, keep what is on screen and say so.
        // Either way the subscription stays, so a later answer recovers by itself.
        // Once the error state shows, more failures add nothing for the user: log only.
        const { status } = store.getState()
        if (status === 'loading' || status === 'error') {
          deps.log(error)
          if (status === 'loading') store.setState({ status: 'error', me: null })
        } else {
          deps.onError(error)
        }
      },
    )
  }

  /** `users.ensureCurrent`, retried after transient failures; then follow `users.me`. */
  const ensureThenFollow = (current: number, attempt: number) => {
    deps.ensureCurrent().then(
      () => {
        if (current !== generation) return
        followMe(current)
      },
      (error: unknown) => {
        if (current !== generation) return
        if (errorCodeOf(error) === 'UNAUTHENTICATED') {
          // Convex refuses this account (deleted, or the token does not verify).
          deps.onError(error)
          signOutQuietly()
          return
        }
        const delay = ENSURE_RETRY_DELAYS_MS[attempt]
        if (attempt === 0) deps.onError(error)
        else deps.log(error)
        if (delay === undefined) {
          store.setState({ status: 'error', me: null })
          return
        }
        retryTimer = setTimeout(() => {
          retryTimer = null
          if (current === generation) ensureThenFollow(current, attempt + 1)
        }, delay)
      },
    )
  }

  const signIn = (account: string) => {
    const current = ++generation
    cancelPending()
    // Before Convex gets the new account's credentials, so nothing left from the one before can use them.
    store.setState({ status: 'loading', uid: account, me: null })
    deps.connect()
    ensureThenFollow(current, 0)
  }

  const onAuthChange = () => {
    const next = deps.currentUid()
    if (next === uid) return
    uid = next
    if (next !== null) {
      signIn(next)
      return
    }
    generation++
    cancelPending()
    deps.disconnect()
    store.setState({ status: 'signedOut', uid: null, me: null })
  }

  return {
    store,
    start() {
      const unsubscribe = deps.subscribeToAuthState(onAuthChange)
      return () => {
        unsubscribe()
        generation++
        cancelPending()
      }
    },
    retry() {
      if (store.getState().status !== 'error' || typeof uid !== 'string') return
      signIn(uid)
    },
  }
}
