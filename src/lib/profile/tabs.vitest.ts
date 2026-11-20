import { describe, expect, test } from 'vitest'
import { profileTab } from './tabs'

describe('profileTab', () => {
  test("keeps the chosen tab on the same profile and starts over on another one", () => {
    const state = { username: 'ana', tab: 'live' as const }
    expect(profileTab(state, 'ana')).toBe('live')
    expect(profileTab(state, 'ben')).toBe('posts')
  })
})
