// Navigation items, derived from the route table, and where each surface shows them.
// "Create" is not a route: it opens the composer dialog, so surfaces render it themselves.
import type { IconName } from '@/lib/icons/icons'
import { buildPath, matchRoute } from '@/lib/router'
import { routes } from '@/routes'

export interface NavItem {
  /** The route pattern this item belongs to. */
  path: string
  href: string
  label: string
  icon: IconName
}

// Profile needs a username. Until sign-in and usernames land (Tasks 3–4), it links to
// this placeholder; Task 4 swaps in the signed-in user's username.
const PROFILE_PLACEHOLDER_USERNAME = 'me'

const NAV_ITEMS: readonly NavItem[] = routes.flatMap((route) =>
  route.nav
    ? [{ path: route.path, href: buildPath(route.path, { username: PROFILE_PLACEHOLDER_USERNAME }), ...route.nav }]
    : [],
)

function item(path: string): NavItem {
  const found = NAV_ITEMS.find((candidate) => candidate.path === path)
  if (!found) throw new Error(`No nav item for route ${path}`)
  return found
}

/** True when `path` is the page this item links to. */
export function isActive(navItem: NavItem, path: string): boolean {
  return matchRoute(navItem.href, path) !== null
}

export const GO_LIVE = item('/creator/go-live')

/** Desktop rail: every item except Go Live, which sits with Create as an action. */
export const RAIL_ITEMS = NAV_ITEMS.filter((navItem) => navItem !== GO_LIVE)

/** Phone bottom bar: two items, Create in the middle, two items. */
export const BOTTOM_LEFT = [item('/'), item('/explore')]
export const BOTTOM_RIGHT = [item('/live'), item('/u/:username')]

/** Phone top bar icons: what the bottom bar has no room for. */
export const TOP_BAR_ITEMS = [GO_LIVE, item('/bookmarks'), item('/notifications')]
