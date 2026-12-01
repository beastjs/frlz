// The browser tab's title for a route. App.btsx sets it on every route change.
import type { RouteDef } from './router'

const APP_NAME = 'freshpic'

/** A profile's tab: `"<Display name> (@username) · freshpic"`. */
export function profileTitle(displayName: string, username: string): string {
  return `${displayName} (@${username}) · ${APP_NAME}`
}

/** A post page's tab: `"Post by <Display name> (@username) · freshpic"`. */
export function postTitle(displayName: string, username: string): string {
  return `Post by ${displayName} (@${username}) · ${APP_NAME}`
}

/** `"<title> · freshpic"`; just `"freshpic"` on Home; the 404 page when `route` is null. */
export function pageTitle(route: RouteDef | null): string {
  if (route === null) return `Page not found · ${APP_NAME}`
  if (route.path === '/') return APP_NAME
  return `${route.title} · ${APP_NAME}`
}
