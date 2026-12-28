import { afterEach, describe, expect, test, vi } from 'vitest'
import { createSession, ENSURE_RETRY_DELAYS_MS, statusFor, type MeResult, type SessionDeps } from './sessionCore'

/** An account that has claimed a username (pass `null` for one still at onboarding). */
const me = (id: string, username: string | null = id): NonNullable<MeResult> =>
  ({
    user: { _id: id, email: `${id}@example.test` },
    profile: username === null ? null : { userId: id, username, displayName: username },
  }) as unknown as NonNullable<MeResult>

const transient = { data: { code: 'RATE_LIMITED' } }

/** Fake Firebase + Convex. Every async step is resolved by hand. */
function fakeDeps() {
  let authListener: (() => void) | null = null
  let uid: string | null = null
  const ensure: { resolve: (id: string) => void; reject: (err: unknown) => void }[] = []
  const meWatches: { onResult: (me: MeResult) => void; onError: (error: Error) => void; stopped: boolean }[] = []
  const deps: SessionDeps = {
    subscribeToAuthState: (listener) => {
      authListener = listener
      return () => {
        authListener = null
      }
    },
    currentUid: () => uid,
    connect: vi.fn(),
    disconnect: vi.fn(),
    ensureCurrent: vi.fn(() => new Promise<unknown>((resolve, reject) => ensure.push({ resolve, reject }))),
    watchMe: vi.fn((onResult: (me: MeResult) => void, onError: (error: Error) => void) => {
      const watch = { onResult, onError, stopped: false }
      meWatches.push(watch)
      return () => {
        watch.stopped = true
      }
    }),
    signOut: vi.fn(async () => {}),
    onError: vi.fn(),
    log: vi.fn(),
  }
  return {
    deps,
    ensure,
    meWatches,
    /** Firebase reports a (new) auth state. */
    auth(next: string | null) {
      uid = next
      authListener?.()
    },
  }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(() => {
  vi.useRealTimers()
})

describe('statusFor', () => {
  test('needs a username until the profile exists', () => {
    expect(statusFor(me('user-1', null))).toBe('needsUsername')
    expect(statusFor(me('user-1', 'ana'))).toBe('ready')
    const suspended = me('user-1', null)
    suspended.user.status = 'suspended'
    expect(statusFor(suspended)).toBe('ready')
  })
})

describe('createSession', () => {
  test('starts loading', () => {
    const { deps } = fakeDeps()
    const session = createSession(deps)
    expect(session.store.getState()).toEqual({ status: 'loading', uid: null, me: null })
  })

  test('signed out: clears Convex auth', () => {
    const fake = fakeDeps()
    const session = createSession(fake.deps)
    session.start()
    fake.auth(null)
    expect(session.store.getState()).toEqual({ status: 'signedOut', uid: null, me: null })
    expect(fake.deps.disconnect).toHaveBeenCalled()
    expect(fake.deps.ensureCurrent).not.toHaveBeenCalled()
  })

  test('signed in: authenticates Convex, ensures the row, then follows users.me', async () => {
    const fake = fakeDeps()
    const session = createSession(fake.deps)
    session.start()
    fake.auth('uid-ana')
    expect(session.store.getState().status).toBe('loading')
    expect(fake.deps.connect).toHaveBeenCalledTimes(1)
    expect(fake.deps.ensureCurrent).toHaveBeenCalledTimes(1)
    expect(fake.deps.watchMe).not.toHaveBeenCalled()

    fake.ensure[0].resolve('user-1')
    await flush()
    expect(fake.deps.watchMe).toHaveBeenCalledTimes(1)
    fake.meWatches[0].onResult(me('user-1'))
    expect(session.store.getState()).toEqual({ status: 'ready', uid: 'uid-ana', me: me('user-1') })
  })

  test('the same user reported twice does not re-run sign-in', () => {
    const fake = fakeDeps()
    const session = createSession(fake.deps)
    session.start()
    fake.auth('uid-ana')
    fake.auth('uid-ana')
    expect(fake.deps.ensureCurrent).toHaveBeenCalledTimes(1)
  })

  test('sign-out stops following users.me', async () => {
    const fake = fakeDeps()
    const session = createSession(fake.deps)
    session.start()
    fake.auth('uid-ana')
    fake.ensure[0].resolve('user-1')
    await flush()
    fake.meWatches[0].onResult(me('user-1'))
    fake.auth(null)
    expect(fake.meWatches[0].stopped).toBe(true)
    expect(session.store.getState()).toEqual({ status: 'signedOut', uid: null, me: null })
  })

  test('a new account without a username needs one', async () => {
    const fake = fakeDeps()
    const session = createSession(fake.deps)
    session.start()
    fake.auth('uid-ana')
    fake.ensure[0].resolve('user-1')
    await flush()
    fake.meWatches[0].onResult(me('user-1', null))
    expect(session.store.getState()).toEqual({ status: 'needsUsername', uid: 'uid-ana', me: me('user-1', null) })
    fake.meWatches[0].onResult(me('user-1', 'ana'))
    expect(session.store.getState().status).toBe('ready')
  })

  test('a refused account (ensureCurrent throws UNAUTHENTICATED) reports the error and signs out of Firebase', async () => {
    const fake = fakeDeps()
    const session = createSession(fake.deps)
    session.start()
    fake.auth('uid-ana')
    const error = { data: { code: 'UNAUTHENTICATED' } }
    fake.ensure[0].reject(error)
    await flush()
    expect(fake.deps.onError).toHaveBeenCalledWith(error)
    expect(fake.deps.signOut).toHaveBeenCalled()
    expect(fake.deps.watchMe).not.toHaveBeenCalled()
  })

  test('a transient ensureCurrent failure toasts once, retries with backoff and keeps you signed in', async () => {
    vi.useFakeTimers()
    const fake = fakeDeps()
    const session = createSession(fake.deps)
    session.start()
    fake.auth('uid-ana')
    fake.ensure[0].reject(transient)
    await vi.advanceTimersByTimeAsync(0)
    expect(fake.deps.onError).toHaveBeenCalledTimes(1)
    expect(fake.deps.signOut).not.toHaveBeenCalled()
    expect(fake.deps.ensureCurrent).toHaveBeenCalledTimes(1)
    expect(session.store.getState().status).toBe('loading')

    await vi.advanceTimersByTimeAsync(ENSURE_RETRY_DELAYS_MS[0])
    expect(fake.deps.ensureCurrent).toHaveBeenCalledTimes(2)
    fake.ensure[1].resolve('user-1')
    await vi.advanceTimersByTimeAsync(0)
    fake.meWatches[0].onResult(me('user-1'))
    expect(session.store.getState().status).toBe('ready')
    expect(fake.deps.onError).toHaveBeenCalledTimes(1)
  })

  test('ensureCurrent failing every retry shows the error state; retry() starts over', async () => {
    vi.useFakeTimers()
    const fake = fakeDeps()
    const session = createSession(fake.deps)
    session.start()
    fake.auth('uid-ana')
    for (let attempt = 0; attempt <= ENSURE_RETRY_DELAYS_MS.length; attempt++) {
      fake.ensure[attempt].reject(transient)
      await vi.advanceTimersByTimeAsync(ENSURE_RETRY_DELAYS_MS[attempt] ?? 0)
    }
    expect(fake.deps.ensureCurrent).toHaveBeenCalledTimes(ENSURE_RETRY_DELAYS_MS.length + 1)
    expect(session.store.getState()).toEqual({ status: 'error', uid: 'uid-ana', me: null })
    expect(fake.deps.signOut).not.toHaveBeenCalled()

    session.retry()
    expect(session.store.getState().status).toBe('loading')
    expect(fake.deps.ensureCurrent).toHaveBeenCalledTimes(ENSURE_RETRY_DELAYS_MS.length + 2)
    fake.ensure.at(-1)?.resolve('user-1')
    await vi.advanceTimersByTimeAsync(0)
    fake.meWatches[0].onResult(me('user-1'))
    expect(session.store.getState().status).toBe('ready')
  })

  test('a pending retry is dropped when you sign out', async () => {
    vi.useFakeTimers()
    const fake = fakeDeps()
    const session = createSession(fake.deps)
    session.start()
    fake.auth('uid-ana')
    fake.ensure[0].reject(transient)
    await vi.advanceTimersByTimeAsync(0)
    fake.auth(null)
    await vi.advanceTimersByTimeAsync(ENSURE_RETRY_DELAYS_MS[0])
    expect(fake.deps.ensureCurrent).toHaveBeenCalledTimes(1)
    expect(session.store.getState().status).toBe('signedOut')
  })

  test('users.me failing before its first result shows the error state, not endless loading', async () => {
    const fake = fakeDeps()
    const session = createSession(fake.deps)
    session.start()
    fake.auth('uid-ana')
    fake.ensure[0].resolve('user-1')
    await flush()
    const error = new Error('boom')
    fake.meWatches[0].onError(error)
    expect(session.store.getState()).toEqual({ status: 'error', uid: 'uid-ana', me: null })
    expect(fake.deps.log).toHaveBeenCalledWith(error)
    expect(fake.deps.signOut).not.toHaveBeenCalled()

    // A later answer on the same subscription recovers by itself.
    fake.meWatches[0].onResult(me('user-1'))
    expect(session.store.getState().status).toBe('ready')
  })

  test('further users.me errors in the error state are only logged', async () => {
    const fake = fakeDeps()
    const session = createSession(fake.deps)
    session.start()
    fake.auth('uid-ana')
    fake.ensure[0].resolve('user-1')
    await flush()
    fake.meWatches[0].onError(new Error('boom'))
    fake.meWatches[0].onError(new Error('boom again'))
    fake.meWatches[0].onError(new Error('and again'))
    expect(session.store.getState().status).toBe('error')
    expect(fake.deps.onError).not.toHaveBeenCalled()
    expect(fake.deps.log).toHaveBeenCalledTimes(3)
  })

  test('retry() after a users.me failure resubscribes from scratch', async () => {
    const fake = fakeDeps()
    const session = createSession(fake.deps)
    session.start()
    fake.auth('uid-ana')
    fake.ensure[0].resolve('user-1')
    await flush()
    fake.meWatches[0].onError(new Error('boom'))
    session.retry()
    expect(fake.meWatches[0].stopped).toBe(true)
    expect(session.store.getState().status).toBe('loading')
    fake.ensure[1].resolve('user-1')
    await flush()
    fake.meWatches[1].onResult(me('user-1'))
    expect(session.store.getState().status).toBe('ready')
  })

  test('retry() does nothing unless the session failed', () => {
    const fake = fakeDeps()
    const session = createSession(fake.deps)
    session.start()
    fake.auth('uid-ana')
    session.retry()
    expect(fake.deps.ensureCurrent).toHaveBeenCalledTimes(1)
  })

  test('users.me failing after a result keeps the session and reports the error', async () => {
    const fake = fakeDeps()
    const session = createSession(fake.deps)
    session.start()
    fake.auth('uid-ana')
    fake.ensure[0].resolve('user-1')
    await flush()
    fake.meWatches[0].onResult(me('user-1'))
    const error = new Error('boom')
    fake.meWatches[0].onError(error)
    expect(session.store.getState()).toEqual({ status: 'ready', uid: 'uid-ana', me: me('user-1') })
    expect(fake.deps.onError).toHaveBeenCalledWith(error)
  })

  test('an ensureCurrent that finishes after sign-out is ignored', async () => {
    const fake = fakeDeps()
    const session = createSession(fake.deps)
    session.start()
    fake.auth('uid-ana')
    fake.auth(null)
    fake.ensure[0].resolve('user-1')
    await flush()
    expect(fake.deps.watchMe).not.toHaveBeenCalled()
    expect(session.store.getState().status).toBe('signedOut')
  })

  test('switching accounts follows the new account only', async () => {
    const fake = fakeDeps()
    const session = createSession(fake.deps)
    session.start()
    fake.auth('uid-ana')
    fake.ensure[0].resolve('user-1')
    await flush()
    fake.auth('uid-ben')
    expect(fake.meWatches[0].stopped).toBe(true)
    expect(session.store.getState()).toEqual({ status: 'loading', uid: 'uid-ben', me: null })
    fake.ensure[1].resolve('user-2')
    await flush()
    fake.meWatches[0].onResult(me('user-1'))
    expect(session.store.getState().status).toBe('loading')
    fake.meWatches[1].onResult(me('user-2'))
    expect(session.store.getState()).toEqual({ status: 'ready', uid: 'uid-ben', me: me('user-2') })
  })

  test('the account disappearing while signed in signs out of Firebase', async () => {
    const fake = fakeDeps()
    const session = createSession(fake.deps)
    session.start()
    fake.auth('uid-ana')
    fake.ensure[0].resolve('user-1')
    await flush()
    fake.meWatches[0].onResult(me('user-1'))
    fake.meWatches[0].onResult(null)
    expect(fake.deps.signOut).toHaveBeenCalled()
  })

  test('stop() unsubscribes from Firebase and Convex', async () => {
    const fake = fakeDeps()
    const session = createSession(fake.deps)
    const stop = session.start()
    fake.auth('uid-ana')
    fake.ensure[0].resolve('user-1')
    await flush()
    stop()
    expect(fake.meWatches[0].stopped).toBe(true)
    fake.auth(null)
    expect(session.store.getState().status).toBe('loading')
  })
})
