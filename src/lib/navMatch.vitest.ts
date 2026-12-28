import { describe, expect, test } from 'vitest'
import { isNavActive } from './navMatch'

describe('isNavActive', () => {
  const profile = { path: '/u/:username', href: '/u/Ana' }
  const explore = { path: '/explore', href: '/explore' }

  test('matches the page the item links to', () => {
    expect(isNavActive(explore, '/explore')).toBe(true)
    expect(isNavActive(explore, '/explore/')).toBe(true)
    expect(isNavActive(explore, '/live')).toBe(false)
  })

  test('Profile is active on your profile in any letter case, not on others', () => {
    expect(isNavActive(profile, '/u/Ana')).toBe(true)
    expect(isNavActive(profile, '/u/ana')).toBe(true)
    expect(isNavActive(profile, '/u/ANA')).toBe(true)
    expect(isNavActive(profile, '/u/ben')).toBe(false)
  })

  test('an item is also active on the other pages it names, not on pages under them', () => {
    const reels = { path: '/reels', href: '/reels', also: ['/live'] }
    expect(isNavActive(reels, '/reels')).toBe(true)
    expect(isNavActive(reels, '/live')).toBe(true)
    expect(isNavActive(reels, '/live/abc')).toBe(false)
    expect(isNavActive(reels, '/explore')).toBe(false)
  })

  test("Profile's sign-in fallback is never active", () => {
    expect(isNavActive({ path: '/u/:username', href: '/login' }, '/login')).toBe(false)
  })
})
