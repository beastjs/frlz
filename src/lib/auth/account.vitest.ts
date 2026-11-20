import { describe, expect, test } from 'vitest'
import { accountName } from './account'

describe('accountName', () => {
  test('is the email name until profiles bring display names', () => {
    expect(accountName({ email: 'ana.maria@example.com' })).toBe('ana.maria')
  })

  test('falls back when there is no email', () => {
    expect(accountName({})).toBe('Your account')
    expect(accountName({ email: '' })).toBe('Your account')
  })
})
