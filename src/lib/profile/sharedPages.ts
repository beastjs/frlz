// How far "Shared with you" had been opened on each visit to a profile, so Back from a
// post finds the same list, and its place on the page. Only a count: the shares are asked
// for again. In memory only, so a reload starts from the first page.

const KEPT_ENTRIES = 20
const pages = new Map<string, number>()

/** Pages to load at this history entry: as many as it had when it was left, else one. */
export function sharedPages(entry: string): number {
  return pages.get(entry) ?? 1
}

export function rememberSharedPages(entry: string, count: number): void {
  // Deleted first, so the map runs from the oldest save to the newest.
  pages.delete(entry)
  pages.set(entry, count)
  for (const oldest of pages.keys()) {
    if (pages.size <= KEPT_ENTRIES) break
    pages.delete(oldest)
  }
}
