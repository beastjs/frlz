// Infinite scroll: a sentinel element at the end of a list asks for the next page when
// it comes within a screen of the viewport.
import { useEffect, useRef } from 'octane'
import type { PaginatedStatus } from './convex/paginated'

/** Attach the returned ref to an element after the list's last row. */
export function useLoadMoreOnScroll(status: PaginatedStatus, loadMore: (numItems: number) => void, pageSize: number) {
  const ref = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const element = ref.current
    if (element === null || status !== 'canLoadMore' || typeof IntersectionObserver === 'undefined') return
    // A fresh observer per page reports at once if the sentinel is still in view, so a
    // short page on a tall screen keeps loading.
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore(pageSize)
      },
      { rootMargin: '0px 0px 100% 0px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [status, loadMore, pageSize])
  return ref
}
