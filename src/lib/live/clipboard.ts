// Copying text the page may still have to fetch (the stream key). Safari and iOS only
// allow a clipboard write that starts inside the click, so when `ClipboardItem` exists the
// write starts at once with the text as a pending blob; otherwise it falls back to
// `writeText` once the text is in. The text is never kept.

class Skipped extends Error {}

/**
 * Copies `source()`'s text. Call it synchronously from the click handler. Resolves
 * `'copied'`, or `'skipped'` when `source` gave null (it already reported why). Rejects
 * with the clipboard's error, or a TypeError when there is no clipboard (plain HTTP).
 */
export function copyText(source: () => Promise<string | null> | string): Promise<'copied' | 'skipped'> {
  let skipped = false
  const text = Promise.resolve().then(source).then((value) => {
    if (value === null) {
      skipped = true
      throw new Skipped()
    }
    return value
  })
  let write: Promise<void>
  try {
    const clipboard = navigator.clipboard
    if (typeof ClipboardItem !== 'undefined' && typeof clipboard?.write === 'function') {
      const blob = text.then((value) => new Blob([value], { type: 'text/plain' }))
      write = clipboard.write([new ClipboardItem({ 'text/plain': blob })])
    } else {
      write = text.then((value) => clipboard.writeText(value))
    }
  } catch (error) {
    write = Promise.reject(error)
  }
  // `text` may reject before `write` is awaited; keep that from being reported as unhandled.
  text.catch(() => {})
  return write.then(
    () => (skipped ? 'skipped' : 'copied'),
    (error: unknown) => {
      if (skipped || error instanceof Skipped) return 'skipped'
      throw error
    },
  )
}
