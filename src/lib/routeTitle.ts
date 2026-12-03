// The browser tab's title for a route. App.btsx sets it on every route change.
import type { RouteDef } from './router'

const APP_NAME = 'Super Crush'

export function appPageTitle(title: string): string {
  return `${title} · ${APP_NAME}`
}

/** A profile's tab: `"<Display name> (@username) · Super Crush"`. */
export function profileTitle(displayName: string, username: string): string {
  return appPageTitle(`${displayName} (@${username})`)
}

/** A post page's tab: `"Post by <Display name> (@username) · Super Crush"`. */
export function postTitle(displayName: string, username: string): string {
  return appPageTitle(`Post by ${displayName} (@${username})`)
}

/** `"<title> · Super Crush"`; just `"Super Crush"` on Home; the 404 page when `route` is null. */
export function pageTitle(route: RouteDef | null): string {
  if (route === null) return appPageTitle('Page not found')
  if (route.path === '/') return APP_NAME
  return appPageTitle(route.title)
}
