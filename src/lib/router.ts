// The app's only router. Paths are matched segment by segment; `:name` captures one
// segment, URI-decoded. Nothing here touches `window` at module load, so the pure
// helpers (matchRoute, buildPath, resolveRoute) run under any test environment.
import { useMemo, useSyncExternalStore } from 'octane'
import type { ComponentBody } from 'octane'
import type { ComponentLoader } from './componentLoader'
import type { IconName } from './icons/icons'
import { jumpPageTo } from './pageScroll'
import { createScrollMemory, documentScroll } from './scrollMemory'

export type RouteAuth = 'required' | 'optional'

export interface RouteDef {
  /** Pattern such as `/u/:username`. */
  path: string
  page: ComponentLoader<ComponentBody>
  /** The page's name: the browser tab reads "<title> · Super Crush" (see routeTitle.ts). */
  title: string
  /** Task 3's sign-in guard reads this. */
  auth: RouteAuth
  /** Present when the route has a navigation item. */
  nav?: {
    label: string
    icon: IconName
    /** Other paths that highlight the item: sections of it with a page of their own. */
    also?: readonly string[]
  }
}

export type RouteParams = Record<string, string>

export interface RouteMatch {
  /** The pathname alone, without `?query` or `#hash`. */
  path: string
  params: RouteParams
  route: RouteDef | null
  /** The raw query string, `?` included (`''` when there is none). */
  search: string
  /** The query string's values, first one per key (`?q=ana` → `{ q: 'ana' }`). */
  query: RouteParams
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

/** First route in table order whose pattern matches `path` (a pathname, no query). */
export function resolveRoute(routes: readonly RouteDef[], path: string, search = ''): RouteMatch {
  const query = parseQuery(search)
  for (const route of routes) {
    const params = matchRoute(route.path, path)
    if (params !== null) return { path, params, route, search, query }
  }
  return { path, params: {}, route: null, search, query }
}

/**
 * A query string's values, decoded, first one per key. Every key is an own property,
 * `toString`, `constructor` and `__proto__` included: own-property checks see past the
 * prototype, and defineProperty stores `__proto__` as data instead of a prototype swap.
 */
export function parseQuery(search: string): RouteParams {
  const query: RouteParams = {}
  for (const [key, value] of new URLSearchParams(search)) {
    if (!Object.hasOwn(query, key)) {
      Object.defineProperty(query, key, { value, enumerable: true, writable: true, configurable: true })
    }
  }
  return query
}

/** `resolveRoute` for a location such as `/search?q=ana` (pathname + query string). */
export function resolveLocation(routes: readonly RouteDef[], location: string): RouteMatch {
  const at = location.indexOf('?')
  return at === -1 ? resolveRoute(routes, location) : resolveRoute(routes, location.slice(0, at), location.slice(at))
}

/**
 * Where a new query string for the page at `path` goes, or null once the browser is on
 * another page: query updates are batched, and a late one mustn't land there.
 */
export function queryLocation(location: { pathname: string; hash: string }, path: string, search: URLSearchParams): string | null {
  if (location.pathname !== path) return null
  const query = search.toString()
  return path + (query === '' ? '' : `?${query}`) + location.hash
}

let routeTable: readonly RouteDef[] = []

/** Called once at startup with the table from src/routes.ts. */
export function registerRoutes(routes: readonly RouteDef[]): void {
  routeTable = routes
}

/** Load the page linked by this URL without mounting it or starting its queries. */
export function prefetchRoute(href: string): void {
  if (!href.startsWith('/') || href.startsWith('//')) return
  const [pathname] = href.split(/[?#]/, 1)
  if (pathname === window.location.pathname) return
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection
  if (connection?.saveData || connection?.effectiveType?.endsWith('2g')) return
  resolveRoute(routeTable, pathname).route?.page.preload()
}

/** The parts of `window` the history store uses (tests pass a stand-in). */
export interface BrowserLike {
  location: { pathname: string; search: string; hash: string; href: string }
  history: {
    readonly state?: unknown
    pushState: (data: unknown, unused: string, url: string) => void
    replaceState: (data: unknown, unused: string, url: string) => void
  }
  scrollTo: (x: number, y: number) => void
  addEventListener: (type: 'popstate', listener: () => void) => void
  removeEventListener: (type: 'popstate', listener: () => void) => void
}

/**
 * The URL as an external store. The snapshot is pathname + query string, so a change to
 * the query alone re-renders subscribers (a `#hash` change does not). `browser` is read
 * on each call, never at module load. `newEntry` makes the state of each entry added;
 * replacing an entry keeps its state.
 */
export function createHistory(
  browser: () => BrowserLike,
  resetScroll = (win: BrowserLike) => win.scrollTo(0, 0),
  newEntry: () => unknown = () => null,
) {
  const listeners = new Set<() => void>()

  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener)
    browser().addEventListener('popstate', listener)
    return () => {
      listeners.delete(listener)
      browser().removeEventListener('popstate', listener)
    }
  }

  const getSnapshot = (): string => {
    const { pathname, search } = browser().location
    return pathname + search
  }

  /**
   * Go to an in-app path (may include `?query` and `#hash`) without a page load. A new
   * page starts at the top; a change to the query or hash alone keeps the scroll position.
   */
  const navigate = (path: string, opts: { replace?: boolean } = {}): void => {
    const win = browser()
    const { pathname, search, hash } = win.location
    if (path === pathname + search + hash) return
    const nextPathname = new URL(path, win.location.href).pathname
    if (opts.replace) {
      win.history.replaceState(win.history.state ?? null, '', path)
    } else {
      win.history.pushState(newEntry(), '', path)
      if (nextPathname !== pathname) resetScroll(win)
    }
    for (const listener of listeners) listener()
  }

  return { subscribe, getSnapshot, navigate }
}

// Each history entry carries an id, so Back and Forward find the position it was left at.
const FIRST_ENTRY = 'first'
const entryOf = (state: unknown): string => (state as { entry?: string } | null)?.entry ?? FIRST_ENTRY
const scrollMemory = createScrollMemory(documentScroll(jumpPageTo), FIRST_ENTRY)

const browserHistory = createHistory(() => window, () => jumpPageTo(0), () => {
  scrollMemory.scrolled()
  const entry = crypto.randomUUID()
  scrollMemory.enter(entry)
  return { entry }
})

/** Called once at startup: Back and Forward return to where each page was left. */
export function startScrollMemory(): void {
  scrollMemory.enter(entryOf(window.history.state))
  window.addEventListener('scroll', scrollMemory.scrolled, { passive: true })
  window.addEventListener('popstate', (event) => scrollMemory.returnTo(entryOf(event.state)))
}

/** The id of the history entry the browser is on: the same again after Back or Forward returns to it. */
export function currentEntry(): string {
  return entryOf(window.history.state)
}

const getServerSnapshot = () => '/'

/** Go to an in-app path (may include `?query` and `#hash`) without a page load. */
export const navigate: (path: string, opts?: { replace?: boolean }) => void = browserHistory.navigate

/**
 * The current path, its params, the matching route (null renders the 404 page) and the
 * query string. Re-renders when the path or the query changes.
 */
export function useRoute(): RouteMatch {
  const location = useSyncExternalStore(browserHistory.subscribe, browserHistory.getSnapshot, getServerSnapshot)
  return useMemo(() => resolveLocation(routeTable, location), [location])
}
