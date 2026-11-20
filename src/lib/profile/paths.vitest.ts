import { describe, expect, test } from 'vitest'
import { profileNavHref, profilePath } from './paths'

describe('profilePath', () => {
  test('is /u/<username>, encoded', () => {
    expect(profilePath('Ana_1')).toBe('/u/Ana_1')
  })
})

describe('profileNavHref', () => {
  test('links to your profile once you have a username', () => {
    expect(profileNavHref('ready', 'ana')).toBe('/u/ana')
  })

  test('links to onboarding while you need one', () => {
    expect(profileNavHref('needsUsername', null)).toBe('/onboarding')
  })

  test('links to sign in otherwise', () => {
    expect(profileNavHref('signedOut', null)).toBe('/login')
    expect(profileNavHref('loading', null)).toBe('/login')
    expect(profileNavHref('error', null)).toBe('/login')
  })
})
