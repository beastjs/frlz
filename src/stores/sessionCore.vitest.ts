import { describe, expect, test, vi } from 'vitest'
import { createSession, type MeResult, type SessionDeps } from './sessionCore'

const me = (id: string): NonNullable<MeResult> =>
  ({ user: { _id: id, email: `${id}@example.test` }, profile: null }) as unknown as NonNullable<MeResult>

/** Fake Firebase + Convex. Every async step is resolved by hand. */
function fakeDeps() {
  let authListener: (() => void) | null = null
  let uid: string | null = null
  const ensure: { resolve: (id: string) => void; reject: (err: unknown) => void }[] = []
  const meWatches: { onResult: (me: MeResult) => void; stopped: boolean }[] = []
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
    watchMe: vi.fn((onResult: (me: MeResult) => void) => {
      const watch = { onResult, stopped: false }
      meWatches.push(watch)
      return () => {
        watch.stopped = true
      }
    }),
    signOut: vi.fn(async () => {}),
    onError: vi.fn(),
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

describe('createSession', () => {
  test('starts loading', () => {
    const { deps } = fakeDeps()
    const session = createSession(deps)
    expect(session.store.getState()).toEqual({ status: 'loading', me: null })
  })

  test('signed out: clears Convex auth', () => {
    const fake = fakeDeps()
    const session = createSession(fake.deps)
    session.start()
    fake.auth(null)
    expect(session.store.getState()).toEqual({ status: 'signedOut', me: null })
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
    expect(session.store.getState()).toEqual({ status: 'ready', me: me('user-1') })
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
    expect(session.store.getState()).toEqual({ status: 'signedOut', me: null })
  })

  test('a refused account (ensureCurrent throws) reports the error and signs out of Firebase', async () => {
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
    expect(session.store.getState()).toEqual({ status: 'loading', me: null })
    fake.ensure[1].resolve('user-2')
    await flush()
    fake.meWatches[0].onResult(me('user-1'))
    expect(session.store.getState().status).toBe('loading')
    fake.meWatches[1].onResult(me('user-2'))
    expect(session.store.getState()).toEqual({ status: 'ready', me: me('user-2') })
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
