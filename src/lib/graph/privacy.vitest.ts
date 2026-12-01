import { describe, expect, test } from 'vitest'
import { privacyToast } from './privacy'

describe('privacyToast', () => {
  test('says what the switch did', () => {
    expect(privacyToast(true)).toEqual({ title: 'Your account is private', description: 'Only your followers can see your posts and lives.' })
    expect(privacyToast(false)).toEqual({ title: 'Your account is public', description: 'Anyone can see your posts and lives.' })
  })
})
