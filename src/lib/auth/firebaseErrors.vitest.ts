import { describe, expect, test } from 'vitest'
import { authErrorMessage } from './firebaseErrors'

describe('authErrorMessage', () => {
  test('wrong email or password reads the same, so it does not reveal which accounts exist', () => {
    const message = authErrorMessage({ code: 'auth/invalid-credential' })
    expect(message).toBe(authErrorMessage({ code: 'auth/wrong-password' }))
    expect(message).toBe(authErrorMessage({ code: 'auth/user-not-found' }))
    expect(message).toMatch(/email or password/i)
  })

  test('maps common sign-up problems', () => {
    expect(authErrorMessage({ code: 'auth/email-already-in-use' })).toMatch(/already/i)
    expect(authErrorMessage({ code: 'auth/weak-password' })).toMatch(/password/i)
    expect(authErrorMessage({ code: 'auth/invalid-email' })).toMatch(/email/i)
  })

  test('closing the Google popup is not an error', () => {
    expect(authErrorMessage({ code: 'auth/popup-closed-by-user' })).toBeNull()
    expect(authErrorMessage({ code: 'auth/cancelled-popup-request' })).toBeNull()
  })

  test('anything else gets a generic line', () => {
    expect(authErrorMessage({ code: 'auth/something-new' })).toMatch(/try again/i)
    expect(authErrorMessage(new Error('boom'))).toMatch(/try again/i)
    expect(authErrorMessage(undefined)).toMatch(/try again/i)
  })
})
