import { describe, expect, test } from 'vitest'
import { privacyToast, profileContentHidden } from './privacy'

describe('profileContentHidden', () => {
  test("hides a private account's content from anyone but its owner", () => {
    expect(profileContentHidden({ isPrivate: true, isSelf: false })).toBe(true)
    expect(profileContentHidden({ isPrivate: true, isSelf: true })).toBe(false)
  })

  test('never hides a public account', () => {
    expect(profileContentHidden({ isPrivate: false, isSelf: false })).toBe(false)
  })
})

describe('privacyToast', () => {
  test('says what the switch did', () => {
    expect(privacyToast(true)).toEqual({ title: 'Your account is private', description: 'Only your followers can see your posts and lives.' })
    expect(privacyToast(false)).toEqual({ title: 'Your account is public', description: 'Anyone can see your posts and lives.' })
  })
})
