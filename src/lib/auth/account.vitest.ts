import { describe, expect, test } from 'vitest'
import { accountName } from './account'

describe('accountName', () => {
  test('is the profile display name once there is one', () => {
    expect(accountName({ user: { email: 'ana@example.com' }, profile: { displayName: 'Ana Lima' } })).toBe('Ana Lima')
  })

  test('is the email name before a username is claimed', () => {
    expect(accountName({ user: { email: 'ana.maria@example.com' }, profile: null })).toBe('ana.maria')
  })

  test('falls back when there is no email', () => {
    expect(accountName({ user: {}, profile: null })).toBe('Your account')
    expect(accountName({ user: { email: '' }, profile: null })).toBe('Your account')
  })
})
