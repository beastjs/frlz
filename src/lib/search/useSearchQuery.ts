// The search page's box and the URL, kept in step. What you type is yours at once; once
// it settles (SEARCH_DEBOUNCE_MS) the URL follows, and the results follow the URL. When
// the URL changes some other way (Back, Forward, a link), the box shows the URL's query.
import { useEffect, useRef, useState } from 'octane'
import { navigate, useRoute } from '../router'
import { historyMode, SEARCH_DEBOUNCE_MS, searchPath, searchTab, type SearchTab } from './search'

export interface SearchQuery {
  /** The box's text. */
  draft: string
  setDraft: (value: string) => void
  /** The query in the URL: what the results are for. */
  q: string
  tab: SearchTab
  /** True while the box holds text the URL hasn't caught up with yet. */
  settling: boolean
}

export function useSearchQuery(): SearchQuery {
  const { query } = useRoute()
  const q = (query.q ?? '').trim()
  const tab = searchTab(query.tab)
  const [draft, setDraft] = useState(q)
  // The query this page last put in the URL (or found there).
  const committed = useRef(q)
  useEffect(() => {
    if (q === committed.current) return
    committed.current = q
    setDraft(q)
  }, [q])

  useEffect(() => {
    const next = draft.trim()
    if (next === q) return
    const timer = setTimeout(() => {
      committed.current = next
      navigate(searchPath(next, tab), { replace: historyMode(q) === 'replace' })
    }, SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [draft, q, tab])

  return { draft, setDraft, q, tab, settling: draft.trim() !== q }
}
