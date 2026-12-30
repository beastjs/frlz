import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { api } from '@@/convex/_generated/api'
import { issuePilotToken } from './apiTokenReauth'

const mocks = vi.hoisted(() => ({
  popup: vi.fn(), action: vi.fn(), create: vi.fn(), clear: vi.fn(), getIdToken: vi.fn(),
  auth: { currentUser: null as null | { uid: string; getIdToken: ReturnType<typeof vi.fn> } },
}))
vi.mock('firebase/auth', () => ({ reauthenticateWithPopup: mocks.popup }))
vi.mock('@/lib/firebase', () => ({ auth: mocks.auth, googleProvider: {} }))
vi.mock('convex/browser', () => ({
  ConvexHttpClient: class {
    constructor(...args: unknown[]) { mocks.create(...args) }
    action = mocks.action
    clearAuth = mocks.clear
  },
}))
beforeEach(() => {
  vi.stubEnv('PUBLIC_CONVEX_URL', 'https://test.convex.cloud')
  mocks.auth.currentUser = { uid: 'test', getIdToken: mocks.getIdToken }
  mocks.popup.mockResolvedValue({ user: mocks.auth.currentUser })
  mocks.getIdToken.mockResolvedValue('synthetic-firebase')
  mocks.action.mockResolvedValue('synthetic-response')
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

test('issue with the reauthenticated identity without changing shared socket auth', async () => {
  expect(await issuePilotToken('test', () => true)).toBe('synthetic-response')
  expect(mocks.popup).toHaveBeenCalledWith(mocks.auth.currentUser, expect.anything())
  expect(mocks.getIdToken).toHaveBeenCalledWith(true)
  expect(mocks.create).toHaveBeenCalledWith('https://test.convex.cloud', expect.objectContaining({ auth: 'synthetic-firebase', logger: false }))
  expect(mocks.action).toHaveBeenCalledWith(api.apiTokens.issue, { name: 'Local assistant', days: 7 })
  expect(mocks.clear).toHaveBeenCalledOnce()
})

test('no issuance on cancelled popup, changed Firebase account or stale viewer', async () => {
  mocks.popup.mockRejectedValueOnce(new Error('popup closed'))
  await expect(issuePilotToken('test', () => true)).rejects.toThrow()
  mocks.popup.mockResolvedValueOnce({ user: { uid: 'other' } })
  await expect(issuePilotToken('test', () => true)).rejects.toThrow()
  await expect(issuePilotToken('test', () => false)).rejects.toThrow()
  mocks.getIdToken.mockImplementationOnce(() => {
    mocks.auth.currentUser = null
    return 'stale'
  })
  await expect(issuePilotToken('test', () => true)).rejects.toThrow()
  expect(mocks.create).not.toHaveBeenCalled()
})

test('dismissal during issuance drops the late result and clears auth', async () => {
  let current = true
  mocks.action.mockImplementationOnce(() => { current = false; return 'late' })
  await expect(issuePilotToken('test', () => current)).rejects.toThrow()
  expect(mocks.clear).toHaveBeenCalledOnce()
})
