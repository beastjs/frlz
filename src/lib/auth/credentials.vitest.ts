import { describe, expect, test } from 'vitest'
import { MIN_PASSWORD_LENGTH, validateCredentials } from './credentials'

describe('validateCredentials', () => {
  test('asks for an email first', () => {
    expect(validateCredentials('signIn', '  ', 'secret123')).toEqual({ field: 'email', message: 'Enter your email.' })
  })

  test('rejects an email without @ and a domain', () => {
    expect(validateCredentials('signIn', 'ana', 'secret123')?.field).toBe('email')
    expect(validateCredentials('signIn', 'ana@', 'secret123')?.field).toBe('email')
  })

  test('asks for a password', () => {
    expect(validateCredentials('signIn', 'ana@example.com', '')).toEqual({ field: 'password', message: 'Enter your password.' })
  })

  test(`sign-up needs at least ${MIN_PASSWORD_LENGTH} characters; sign-in does not judge length`, () => {
    expect(validateCredentials('signUp', 'ana@example.com', 'short')?.field).toBe('password')
    expect(validateCredentials('signIn', 'ana@example.com', 'short')).toBeNull()
    expect(validateCredentials('signUp', 'ana@example.com', 'long enough')).toBeNull()
  })
})
