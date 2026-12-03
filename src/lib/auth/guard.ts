// The sign-in guard's decisions, kept pure so they are tested without a browser.
// App.btsx reads each route's `auth` flag (src/routes.ts) through these.
import { ONBOARDING_PATH, profilePath } from '../profile/paths'
import type { RouteDef } from '../router'

/**
 * `needsUsername`: signed in, no profile yet (onboarding). `error`: signed in to Firebase
 * but the Convex account could not be loaded; the app offers Retry and Sign out.
 */
export type SessionStatus = 'loading' | 'signedOut' | 'needsUsername' | 'ready' | 'error'

/** Pages for signed-out visitors only: a signed-in user is sent on to `next`. */
const SIGN_IN_PAGES = new Set(['/login', '/register'])

// Any origin works: `next` is resolved against it and must stay on it.
const BASE = 'https://super-crush.invalid'

export function isSignedIn(status: SessionStatus): boolean {
  return status === 'ready' || status === 'needsUsername'
}

/**
 * Where to go after signing in. Only a same-origin path (with its query and hash) is
 * kept; anything that could leave the site (`https://…`, `//host`, `/\host`, control
 * characters) or loop back to a sign-in page becomes `/`.
 */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith('/')) return '/'
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(next)) return '/'
  let url: URL
  try {
    url = new URL(next, BASE)
  } catch {
    return '/'
  }
  if (url.origin !== BASE || SIGN_IN_PAGES.has(url.pathname)) return '/'
  return url.pathname + url.search + url.hash
}

/** `/login`, remembering where the visitor was going (when that is somewhere worth returning to). */
export function signInPath(next: string): string {
  const target = safeNext(next)
  return target === '/' ? '/login' : `/login?next=${encodeURIComponent(target)}`
}

export interface GuardLocation {
  pathname: string
  search: string
  hash: string
}

/**
 * Where the guard sends this visitor, or null to stay. Waits (null) while loading or
 * failed. `username` is the signed-in user's, once claimed.
 */
export function guardRedirect(
  route: RouteDef | null,
  status: SessionStatus,
  location: GuardLocation,
  username: string | null = null,
): string | null {
  if (route === null || status === 'loading' || status === 'error') return null
  if (status === 'needsUsername') return route.path === ONBOARDING_PATH ? null : ONBOARDING_PATH
  if (route.path === ONBOARDING_PATH && status === 'ready') return username === null ? '/' : profilePath(username)
  if (route.auth === 'required' && status === 'signedOut') {
    return signInPath(location.pathname + location.search + location.hash)
  }
  if (SIGN_IN_PAGES.has(route.path) && isSignedIn(status)) {
    return safeNext(new URLSearchParams(location.search).get('next'))
  }
  return null
}

/** True while the page must not render: its guard decision is pending or a redirect is due. */
export function guardBlocksPage(route: RouteDef | null, status: SessionStatus): boolean {
  if (route === null) return false
  if (route.path === ONBOARDING_PATH) return status !== 'needsUsername'
  if (status === 'needsUsername') return true
  if (route.auth === 'required') return !isSignedIn(status)
  if (SIGN_IN_PAGES.has(route.path)) return status !== 'signedOut'
  return false
}
