// Where profiles live. Pure (no session import) so guard.ts and tests can use it.
import type { SessionStatus } from '../auth/guard'
import { buildPath } from '../router'

export const PROFILE_ROUTE = '/u/:username'
export const ONBOARDING_PATH = '/onboarding'
export const PROFILE_SETTINGS_PATH = '/settings/profile'

export function profilePath(username: string): string {
  return buildPath(PROFILE_ROUTE, { username })
}

/** The Profile nav item's link: your profile, onboarding while you need a username, else sign in. */
export function profileNavHref(status: SessionStatus, username: string | null): string {
  if (status === 'ready' && username !== null) return profilePath(username)
  if (status === 'needsUsername') return ONBOARDING_PATH
  return '/login'
}
