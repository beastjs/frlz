// Which navigation item is the current page. Pure, so it is unit-tested.
import { PROFILE_ROUTE } from './profile/paths'
import { matchRoute } from './router'

/**
 * True when `path` is the page this item links to. Profile links to `/u/<you>`;
 * usernames are unique in any case, so `/u/ANA` is still your profile. Profile's
 * sign-in fallback (`/login`) is never active.
 */
export function isNavActive(item: { path: string; href: string }, path: string): boolean {
  if (matchRoute(item.path, path) === null) return false
  if (item.path === PROFILE_ROUTE) return matchRoute(item.href.toLowerCase(), path.toLowerCase()) !== null
  return matchRoute(item.href, path) !== null
}
