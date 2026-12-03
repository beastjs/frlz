import { componentLoader } from '../componentLoader'
import { describe, expect, test } from 'vitest'
import type { RouteDef } from '../router'
import { guardBlocksPage, guardRedirect, safeNext, signInPath } from './guard'

const page = componentLoader(async () => ({ default: () => {} }))
const settings: RouteDef = { path: '/settings', page, title: 'Settings', auth: 'required' }
const explore: RouteDef = { path: '/explore', page, title: 'Explore', auth: 'optional' }
const login: RouteDef = { path: '/login', page, title: 'Sign in', auth: 'optional' }
const register: RouteDef = { path: '/register', page, title: 'Create account', auth: 'optional' }
const onboarding: RouteDef = { path: '/onboarding', page, title: 'Welcome', auth: 'required' }
const profile: RouteDef = { path: '/u/:username', page, title: 'Profile', auth: 'optional' }
const at = (pathname: string, search = '', hash = '') => ({ pathname, search, hash })

describe('safeNext', () => {
  test('keeps a same-origin path with its query and hash', () => {
    expect(safeNext('/settings')).toBe('/settings')
    expect(safeNext('/u/ana?tab=live#top')).toBe('/u/ana?tab=live#top')
  })

  test('falls back to / when missing or empty', () => {
    expect(safeNext(null)).toBe('/')
    expect(safeNext(undefined)).toBe('/')
    expect(safeNext('')).toBe('/')
  })

  test('rejects absolute and protocol-relative URLs', () => {
    expect(safeNext('https://evil.example/phish')).toBe('/')
    expect(safeNext('//evil.example/phish')).toBe('/')
    expect(safeNext('javascript:alert(1)')).toBe('/')
    expect(safeNext('evil.example')).toBe('/')
  })

  test('rejects backslash and control-character tricks that browsers read as another host', () => {
    expect(safeNext('/\\evil.example')).toBe('/')
    expect(safeNext('/\t/evil.example')).toBe('/')
    expect(safeNext('/\n/evil.example')).toBe('/')
  })

  test('never sends you back to the sign-in pages', () => {
    expect(safeNext('/login')).toBe('/')
    expect(safeNext('/register?next=/settings')).toBe('/')
  })
})

describe('signInPath', () => {
  test('carries where you were going', () => {
    expect(signInPath('/settings')).toBe('/login?next=%2Fsettings')
    expect(signInPath('/u/ana?tab=live')).toBe('/login?next=%2Fu%2Fana%3Ftab%3Dlive')
  })

  test('omits next for home, the sign-in pages and anything unsafe', () => {
    expect(signInPath('/')).toBe('/login')
    expect(signInPath('/login')).toBe('/login')
    expect(signInPath('/register')).toBe('/login')
    expect(signInPath('//evil.example')).toBe('/login')
  })
})

describe('guardRedirect', () => {
  test('waits while the session is loading', () => {
    expect(guardRedirect(settings, 'loading', at('/settings'))).toBeNull()
    expect(guardRedirect(login, 'loading', at('/login'))).toBeNull()
  })

  test('sends signed-out visitors of required routes to sign in, remembering the path', () => {
    expect(guardRedirect(settings, 'signedOut', at('/settings', '?x=1'))).toBe('/login?next=%2Fsettings%3Fx%3D1')
  })

  test('lets signed-in users through required routes', () => {
    expect(guardRedirect(settings, 'ready', at('/settings'), 'ana')).toBeNull()
  })

  test('sends users without a username to onboarding, from any page', () => {
    expect(guardRedirect(settings, 'needsUsername', at('/settings'))).toBe('/onboarding')
    expect(guardRedirect(explore, 'needsUsername', at('/explore'))).toBe('/onboarding')
    expect(guardRedirect(profile, 'needsUsername', at('/u/ben'))).toBe('/onboarding')
    expect(guardRedirect(login, 'needsUsername', at('/login', '?next=%2Fsettings'))).toBe('/onboarding')
    expect(guardRedirect(onboarding, 'needsUsername', at('/onboarding'))).toBeNull()
    expect(guardRedirect(null, 'needsUsername', at('/nope'))).toBeNull()
  })

  test('sends users who have a username from onboarding to their profile', () => {
    expect(guardRedirect(onboarding, 'ready', at('/onboarding'), 'Ana_1')).toBe('/u/Ana_1')
    expect(guardRedirect(onboarding, 'ready', at('/onboarding'), null)).toBe('/')
  })

  test('stays put while the session has failed (the app shows Retry)', () => {
    expect(guardRedirect(settings, 'error', at('/settings'))).toBeNull()
    expect(guardRedirect(login, 'error', at('/login'))).toBeNull()
  })

  test('leaves optional routes and the 404 page alone', () => {
    expect(guardRedirect(explore, 'signedOut', at('/explore'))).toBeNull()
    expect(guardRedirect(null, 'signedOut', at('/nope'))).toBeNull()
  })

  test('sends signed-in users away from sign-in pages to a safe next', () => {
    expect(guardRedirect(login, 'ready', at('/login', '?next=%2Fnotifications'))).toBe('/notifications')
    expect(guardRedirect(register, 'ready', at('/register'))).toBe('/')
    expect(guardRedirect(login, 'ready', at('/login', '?next=https%3A%2F%2Fevil.example'))).toBe('/')
  })

  test('shows sign-in pages to signed-out visitors', () => {
    expect(guardRedirect(login, 'signedOut', at('/login', '?next=%2Fsettings'))).toBeNull()
  })
})

describe('guardBlocksPage', () => {
  test('holds required routes until a signed-in session is known', () => {
    expect(guardBlocksPage(settings, 'loading')).toBe(true)
    expect(guardBlocksPage(settings, 'signedOut')).toBe(true)
    expect(guardBlocksPage(settings, 'ready')).toBe(false)
    expect(guardBlocksPage(settings, 'error')).toBe(true)
  })

  test('holds every page but onboarding while a username is needed', () => {
    expect(guardBlocksPage(settings, 'needsUsername')).toBe(true)
    expect(guardBlocksPage(explore, 'needsUsername')).toBe(true)
    expect(guardBlocksPage(onboarding, 'needsUsername')).toBe(false)
    expect(guardBlocksPage(onboarding, 'ready')).toBe(true)
    expect(guardBlocksPage(onboarding, 'loading')).toBe(true)
  })

  test('holds sign-in pages while loading or once signed in', () => {
    expect(guardBlocksPage(login, 'loading')).toBe(true)
    expect(guardBlocksPage(login, 'ready')).toBe(true)
    expect(guardBlocksPage(login, 'signedOut')).toBe(false)
  })

  test('never holds optional routes or the 404 page', () => {
    expect(guardBlocksPage(explore, 'loading')).toBe(false)
    expect(guardBlocksPage(null, 'loading')).toBe(false)
  })
})
