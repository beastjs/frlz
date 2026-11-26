// Which rows of a live list should animate in: only rows that arrive after the list
// first showed (your new comment, the next page), never the ones it first rendered with,
// so opening a page or switching a sort animates nothing.
import { useLayoutEffect, useState } from 'octane'

export interface InitialRows {
  /** The list these keys belong to (a sort, an opened reply list). */
  scope: string
  keys: Set<string>
}

/** Whether the row `key` is new since the list (in `scope`) first showed. */
export function isEnteringRow(initial: InitialRows | null, scope: string, key: string): boolean {
  return initial !== null && initial.scope === scope && !initial.keys.has(key)
}

/**
 * Remembers the keys a list first showed with (once `ready`: it has rows to show), per
 * `scope`. Returns `isEntering(key)`.
 */
export function useEnteringRows(keys: readonly string[], ready: boolean, scope: string): (key: string) => boolean {
  const [initial, setInitial] = useState<InitialRows | null>(null)
  useLayoutEffect(() => {
    if (!ready || initial?.scope === scope) return
    setInitial({ scope, keys: new Set(keys) })
  }, [ready, scope])
  return (key) => isEnteringRow(initial, scope, key)
}
