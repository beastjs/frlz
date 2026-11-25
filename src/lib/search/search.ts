// The search page's URL and what it shows. The query lives in the URL (`/search?q=…`),
// so Back, Forward and shared links carry it.
import { MAX_QUERY_LENGTH } from '../../../convex/search/query'

export const SEARCH_PATH = '/search'
/** Typing settles this long before the URL (and so the results) follow it. */
export const SEARCH_DEBOUNCE_MS = 200
/** The longest search the server accepts; the search box stops there. */
export const SEARCH_MAX_LENGTH = MAX_QUERY_LENGTH

/** The search page for `q`, trimmed; plain `/search` when nothing is left. */
export function searchPath(q: string): string {
  const query = q.trim()
  return query === '' ? SEARCH_PATH : `${SEARCH_PATH}?q=${encodeURIComponent(query)}`
}

/**
 * How typing moves the URL on from the query `current`: starting a search (from none)
 * adds a history entry, changing it replaces that entry, so Back leaves the search in one
 * step instead of replaying every pause in your typing.
 */
export function historyMode(current: string): 'push' | 'replace' {
  return current === '' ? 'push' : 'replace'
}

export type SearchView = 'idle' | 'loading' | 'empty' | 'results'

/** What the page shows for query `q` given the results so far (undefined while loading). */
export function searchView(q: string, results: readonly unknown[] | undefined): SearchView {
  if (q.trim() === '') return 'idle'
  if (results === undefined) return 'loading'
  return results.length === 0 ? 'empty' : 'results'
}
