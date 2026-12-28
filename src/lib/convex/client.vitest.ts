import { setImmediate as flush } from 'node:timers/promises'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { api } from '../../../convex/_generated/api'

type Account = { uid: string; getIdToken(force: boolean): Promise<string> }
const auth = { currentUser: null as Account | null }
vi.mock('@/lib/firebase', () => ({ auth }))

// Exercise the installed Convex client, including its auth manager and socket pause/resume.
let socket: TestSocket
class TestSocket {
  onopen!: () => void
  onclose!: (event: { code: number; reason: string }) => void
  onmessage!: (event: { data: string }) => void
  credentials: (string | null)[] = []

  constructor() {
    socket = this
  }
  send(data: string) {
    const message = JSON.parse(data)
    if (message.type === 'Authenticate') this.credentials.push(message.tokenType === 'None' ? null : message.value)
  }
  close() {
    this.onclose({ code: 1000, reason: '' })
  }
  confirmSignIn() {
    this.onmessage({ data: JSON.stringify({
      type: 'Transition',
      startVersion: { querySet: 0, ts: 'AAAAAAAAAAA=', identity: 0 },
      endVersion: { querySet: 1, ts: 'AQAAAAAAAAA=', identity: 1 },
      modifications: [],
    }) })
  }
}

let client: typeof import('./client')
beforeEach(async () => {
  vi.resetModules()
  vi.stubEnv('PUBLIC_CONVEX_URL', 'https://test.convex.cloud')
  vi.stubGlobal('WebSocket', TestSocket)
  client = await import('./client')
  socket.onopen()
})

afterEach(async () => {
  await client.convex.close()
  auth.currentUser = null
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

function deferredToken() {
  let resolve!: (token: string) => void
  const promise = new Promise<string>((done) => { resolve = done })
  return { promise, resolve }
}

async function pendingRefresh() {
  const refresh = deferredToken()
  const getIdToken = vi.fn((force: boolean) => force ? refresh.promise : Promise.resolve('first'))
  auth.currentUser = { uid: 'a', getIdToken }
  client.connectConvexAuth()
  await flush()
  expect(socket.credentials).toEqual(['first'])
  socket.confirmSignIn()
  expect(getIdToken).toHaveBeenLastCalledWith(true)
  return refresh.resolve
}

test('a forced refresh completing after sign-out leaves Convex anonymous, including on socket reconnect', async () => {
  const resolve = await pendingRefresh()
  auth.currentUser = null
  client.disconnectConvexAuth()
  expect(socket.credentials).toEqual(['first', null])
  resolve('stale')
  await flush()
  expect(socket.credentials).toEqual(['first', null])
  expect(client.convex.getAuth()).toBeUndefined()

  vi.useFakeTimers()
  const previous = socket
  previous.close()
  await vi.advanceTimersToNextTimerAsync()
  expect(socket).not.toBe(previous)
  socket.onopen()
  expect(socket.credentials).toEqual([])
})

test('sign-out releases anonymous queries without waiting for a pending initial token', async () => {
  const initial = deferredToken()
  auth.currentUser = { uid: 'a', getIdToken: () => initial.promise }
  client.connectConvexAuth()
  auth.currentUser = null
  client.disconnectConvexAuth()
  const send = vi.spyOn(socket, 'send')
  const stop = client.convex.onUpdate(api.users.me, {}, () => {})
  await flush()
  expect(send).toHaveBeenCalledWith(expect.stringContaining('users:me'))
  initial.resolve('stale')
  await flush()
  expect(socket.credentials).toEqual([])
  expect(client.convex.getAuth()).toBeUndefined()
  stop()
})

test.each(['a', 'b'])('sign-out and immediate sign-in as %s retire the old fetcher', async (uid) => {
  const setAuth = vi.spyOn(client.convex, 'setAuth')
  const resolve = await pendingRefresh()
  const oldFetcher = setAuth.mock.calls[0][0]
  auth.currentUser = null
  client.disconnectConvexAuth()
  const getIdToken = vi.fn(async () => 'new')
  auth.currentUser = { uid, getIdToken }
  client.connectConvexAuth()
  await flush()
  resolve('stale')
  await flush()
  expect(await oldFetcher({ forceRefreshToken: true })).toBeNull()
  expect(getIdToken).toHaveBeenCalledTimes(1)
  expect(socket.credentials).toEqual(['first', null, 'new'])
  expect(client.convex.getAuth()?.token).toBe('new')
})

test('switching accounts directly clears the first credential while the second is pending', async () => {
  const resolve = await pendingRefresh()
  const next = deferredToken()
  auth.currentUser = { uid: 'b', getIdToken: () => next.promise }
  client.connectConvexAuth()
  resolve('stale')
  await flush()
  expect(client.convex.getAuth()).toBeUndefined()
  next.resolve('second')
  await flush()
  expect(socket.credentials).toEqual(['first', null, 'second'])
  expect(client.convex.getAuth()?.token).toBe('second')
})

test('a Firebase account change during refresh discards the result before the auth listener runs', async () => {
  const resolve = await pendingRefresh()
  auth.currentUser = { uid: 'b', getIdToken: async () => 'second' }
  resolve('stale')
  await flush()
  expect(socket.credentials).toEqual(['first', null])
  client.connectConvexAuth()
  await flush()
  expect(client.convex.getAuth()?.token).toBe('second')
})
