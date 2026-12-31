// Navigation items, derived from the route table, and where each surface shows them.
// "Create" is not a route: it opens the composer dialog, so surfaces render it themselves.
import type { IconName } from '@/lib/icons/icons'
import { isNavActive } from '@/lib/navMatch'
import { scrollToTop } from '@/lib/pageScroll'
import { PROFILE_ROUTE, profileNavHref } from '@/lib/profile/paths'
import { REELS_PATH } from '@/lib/reels/paths'
import { routes } from '@/routes'
import { useSession } from '@/stores/session'
import { useMemo } from 'octane'

export interface NavItem {
  /** The route pattern this item belongs to. */
  path: string
  href: string
  label: string
  icon: IconName
  /** Other paths where the item is the current one (RouteDef.nav.also). */
  also?: readonly string[]
}

// Every item links to its route's path, except Profile, whose link depends on who is
// signed in: surfaces pass their items through `useNavItems`.
const NAV_ITEMS: readonly NavItem[] = routes.flatMap((route) =>
  route.nav ? [{ path: route.path, href: route.path, ...route.nav }] : []
)

function item(path: string): NavItem {
  const found = NAV_ITEMS.find((candidate) => candidate.path === path)
  if (!found) throw new Error(`No nav item for route ${path}`)
  return found
}

/**
 * `items` with Profile pointing at your profile (`/u/<username>`), at onboarding while
 * you have no username, or at sign in when signed out.
 */
export function useNavItems(items: readonly NavItem[]): readonly NavItem[] {
  const { status, me } = useSession()
  const profileHref = profileNavHref(status, me?.profile?.username ?? null)
  return useMemo(
    () => items.map((navItem) => (navItem.path === PROFILE_ROUTE ? { ...navItem, href: profileHref } : navItem)),
    [items, profileHref]
  )
}

/** True when `path` is the page this item links to (Profile's: in any letter case), or a section of it. */
export const isActive: (navItem: NavItem, path: string) => boolean = isNavActive

/**
 * A tap on a nav item (or the logo, for Home) while already on its page: back to the
 * top, as apps do. Elsewhere, on a section with its own page too (Reels' Live), the link
 * navigates and the new page starts at the top.
 */
export function scrollTopIfActive(navItem: NavItem, path: string): void {
  if (isActive({ ...navItem, also: undefined }, path)) scrollToTop()
}

export const HOME = item('/')
export const GO_LIVE = item('/creator/go-live')

/** Desktop rail: every item except Go Live, which sits with Create as an action. */
const OUTLINE_ICONS: Partial<Record<IconName, IconName>> = {
  home: 'nav-home-outline',
  explore: 'nav-explore-outline',
  reels: 'nav-reels-outline',
  user: 'nav-profile-plain-outline',
}

export const RAIL_ITEMS = NAV_ITEMS.filter((navItem) => navItem !== GO_LIVE).map((navItem) => ({
  ...navItem,
  icon: OUTLINE_ICONS[navItem.icon] ?? navItem.icon,
}))

/** Phone bottom bar: two items, Create in the middle, two items. */
export const BOTTOM_LEFT: readonly NavItem[] = [
  { ...HOME, icon: 'nav-home-outline' },
  { ...item('/explore'), icon: 'nav-explore-outline' },
]
export const BOTTOM_RIGHT: readonly NavItem[] = [
  { ...item(REELS_PATH), icon: 'nav-reels-outline' },
  { ...item(PROFILE_ROUTE), icon: 'nav-profile-plain' },
]

/** Phone top bar icons: what the bottom bar has no room for. */
export const TOP_BAR_ITEMS = [item('/notifications')] // item('/premium'), item(MESSAGES_PATH),
