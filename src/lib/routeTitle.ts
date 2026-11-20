// The browser tab's title for a route. App.btsx sets it on every route change.
import type { RouteDef } from './router'

const APP_NAME = 'freshpic'

/** `"<title> · freshpic"`; just `"freshpic"` on Home; the 404 page when `route` is null. */
export function pageTitle(route: RouteDef | null): string {
  if (route === null) return `Page not found · ${APP_NAME}`
  if (route.path === '/') return APP_NAME
  return `${route.title} · ${APP_NAME}`
}
