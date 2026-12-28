// Opening the Composer from a page. The dialog lives in AppShell, so it outlasts the page
// that asked for it.
import { useEffect, useEffectEvent } from 'octane'

const listeners = new Set<() => void>()

/** Opens the Composer, as Create in the menu does. Without a shell on screen, nothing happens. */
export function requestComposer(): void {
  for (const open of [...listeners]) open()
}

/** Calls `open` for every request from now on. Returns a function that stops it. */
export function onComposerRequest(open: () => void): () => void {
  listeners.add(open)
  return () => listeners.delete(open)
}

/** `open` answers requests while the calling component is mounted. */
export function useComposerRequests(open: () => void): void {
  const answer = useEffectEvent(open)
  useEffect(() => onComposerRequest(() => answer()), [])
}
