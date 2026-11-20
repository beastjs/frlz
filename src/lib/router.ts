// The app's only router. Paths are matched segment by segment; `:name` captures one
// segment, URI-decoded. Nothing here touches `window` at module load, so the pure
// helpers (matchRoute, buildPath, resolveRoute) run under any test environment.
import { useMemo, useSyncExternalStore } from 'octane'
import type { ComponentBody } from 'octane'
import type { IconName } from './icons/icons'

export type RouteAuth = 'required' | 'optional'

export interface RouteDef {
  /** Pattern such as `/u/:username`. */
  path: string
  page: ComponentBody
  /** The page's name: the browser tab reads "<title> · freshpic" (see routeTitle.ts). */
  title: string
  /** Task 3's sign-in guard reads this. */
  auth: RouteAuth
  /** Present when the route has a navigation item. */
  nav?: { label: string; icon: IconName }
}

export type RouteParams = Record<string, string>

export interface RouteMatch {
  path: string
  params: RouteParams
  route: RouteDef | null
}

function segments(path: string): string[] {
  return path.split('/').filter((segment) => segment !== '')
}

/** Params for `path` if it matches `pattern`, else null. A trailing slash is ignored. */
export function matchRoute(pattern: string, path: string): RouteParams | null {
  const expected = segments(pattern)
  const actual = segments(path)
  if (expected.length !== actual.length) return null
  const params: RouteParams = {}
  for (let i = 0; i < expected.length; i++) {
    const part = expected[i]
    if (part.startsWith(':')) {
      try {
        params[part.slice(1)] = decodeURIComponent(actual[i])
      } catch {
        return null
      }
    } else if (part !== actual[i]) {
      return null
    }
  }
  return params
}

/** Fill a pattern's `:params`, URI-encoding each value. */
export function buildPath(pattern: string, params: RouteParams): string {
  return pattern.replace(/:([^/]+)/g, (_, name: string) => {
    const value = params[name]
    if (value === undefined) throw new Error(`buildPath: missing param "${name}" for ${pattern}`)
    return encodeURIComponent(value)
  })
}

/** First route in table order whose pattern matches `path`. */
export function resolveRoute(routes: readonly RouteDef[], path: string): RouteMatch {
  for (const route of routes) {
    const params = matchRoute(route.path, path)
    if (params !== null) return { path, params, route }
  }
  return { path, params: {}, route: null }
}

let routeTable: readonly RouteDef[] = []

/** Called once at startup with the table from src/routes.ts. */
export function registerRoutes(routes: readonly RouteDef[]): void {
  routeTable = routes
}

const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  window.addEventListener('popstate', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('popstate', listener)
  }
}

const getPath = () => window.location.pathname
const getServerPath = () => '/'

/** Go to an in-app path (may include `?query` and `#hash`) without a page load. */
export function navigate(path: string, opts: { replace?: boolean } = {}): void {
  const { pathname, search, hash } = window.location
  if (path === pathname + search + hash) return
  if (opts.replace) {
    window.history.replaceState(null, '', path)
  } else {
    window.history.pushState(null, '', path)
    window.scrollTo(0, 0)
  }
  for (const listener of listeners) listener()
}

/** The current path, its params, and the matching route (null renders the 404 page). */
export function useRoute(): RouteMatch {
  const path = useSyncExternalStore(subscribe, getPath, getServerPath)
  return useMemo(() => resolveRoute(routeTable, path), [path])
}
