// A page that knows a better browser-tab title than its route's (a profile names the
// person) sets it here while mounted; App.btsx prefers it over `pageTitle(route)`.
import { useSyncExternalStore } from 'octane'

let current: string | null = null
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Set (or with null, clear) the current page's own title. */
export function setPageTitle(title: string | null): void {
  if (title === current) return
  current = title
  for (const listener of [...listeners]) listener()
}

export function usePageTitleOverride(): string | null {
  return useSyncExternalStore(subscribe, () => current, () => null)
}
