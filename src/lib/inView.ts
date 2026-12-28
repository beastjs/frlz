/**
 * Says whether `element` is within `rootMargin` of the viewport, now and each time that
 * changes, until the returned function is called. Without IntersectionObserver it always is.
 */
export function watchInView(element: Element, rootMargin: string, onChange: (inView: boolean) => void): () => void {
  if (typeof IntersectionObserver === 'undefined') {
    onChange(true)
    return () => {}
  }
  const observer = new IntersectionObserver(
    (entries) => {
      // Oldest first: a quick scroll past can report coming and going together.
      const latest = entries.at(-1)
      if (latest !== undefined) onChange(latest.isIntersecting)
    },
    { rootMargin },
  )
  observer.observe(element)
  return () => observer.disconnect()
}
