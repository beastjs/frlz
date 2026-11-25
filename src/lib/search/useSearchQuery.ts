// The search page's box and the URL, kept in step. What you type is yours at once; once
// it settles (SEARCH_DEBOUNCE_MS) the URL follows, and the results follow the URL. When
// the URL changes some other way (Back, Forward, a link), the box shows the URL's query.
import { useEffect, useRef, useState } from 'octane'
import { navigate, useRoute } from '../router'
import { useDebouncedValue } from '../useDebouncedValue'
import { historyMode, SEARCH_DEBOUNCE_MS, searchPath } from './search'

export interface SearchQuery {
  /** The box's text. */
  draft: string
  setDraft: (value: string) => void
  /** The query in the URL: what the results are for. */
  q: string
  /** True while the box holds text the URL hasn't caught up with yet. */
  settling: boolean
}

export function useSearchQuery(): SearchQuery {
  const { query } = useRoute()
  const q = (query.q ?? '').trim()
  const [draft, setDraft] = useState(q)
  // The query this page last put in the URL (or found there).
  const committed = useRef(q)
  const settled = useDebouncedValue(draft, SEARCH_DEBOUNCE_MS)

  useEffect(() => {
    if (q === committed.current) return
    committed.current = q
    setDraft(q)
  }, [q])

  useEffect(() => {
    const next = settled.trim()
    if (next === committed.current) return
    const mode = historyMode(committed.current)
    committed.current = next
    navigate(searchPath(next), { replace: mode === 'replace' })
  }, [settled])

  return { draft, setDraft, q, settling: draft.trim() !== q }
}
