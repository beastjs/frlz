import { describe, expect, test, vi } from 'vitest'
import { finishRedirectSignIn } from './redirectResult'

describe('finishRedirectSignIn', () => {
  test('reports a failed Google redirect sign-in', async () => {
    const report = vi.fn()
    const error = Object.assign(new Error('x'), { code: 'auth/account-exists-with-different-credential' })
    await finishRedirectSignIn(() => Promise.reject(error), report)
    expect(report).toHaveBeenCalledWith(expect.stringMatching(/already/i))
  })

  test('stays quiet when there was no redirect or it succeeded', async () => {
    const report = vi.fn()
    await finishRedirectSignIn(() => Promise.resolve(null), report)
    expect(report).not.toHaveBeenCalled()
  })

  test('stays quiet when the user simply closed the sign-in', async () => {
    const report = vi.fn()
    await finishRedirectSignIn(() => Promise.reject({ code: 'auth/popup-closed-by-user' }), report)
    expect(report).not.toHaveBeenCalled()
  })

  test('falls back to a generic message for unknown failures', async () => {
    const report = vi.fn()
    await finishRedirectSignIn(() => Promise.reject(new Error('network down')), report)
    expect(report).toHaveBeenCalledWith(expect.any(String))
  })
})
