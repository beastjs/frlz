// Where each visit to Reels was left, so Back from a profile or post returns to the same
// reel in the same order. In memory only: a reload starts afresh, but for the one reel a
// person left to sign in.
import type { Id } from '../../../convex/_generated/dataModel'

/** Only which reels, never what they showed: by the time the person is back they may not be allowed to see them. */
export interface ReelsVisit {
  order: Id<'posts'>[]
  activeId: Id<'posts'> | null
}

type ViewerId = Id<'users'> | null

const KEPT_VISITS = 5
const visits = new Map<string, { viewerId: ViewerId; visit: ReelsVisit }>()

/** The visit left at this history entry, if the same person (or nobody signed in) made it. */
export function readVisit(entry: string, viewerId: ViewerId): ReelsVisit | null {
  const saved = visits.get(entry)
  return saved !== undefined && saved.viewerId === viewerId ? saved.visit : null
}

export function saveVisit(entry: string, viewerId: ViewerId, visit: ReelsVisit): void {
  // Deleted first, so the map runs from the oldest save to the newest.
  visits.delete(entry)
  visits.set(entry, { viewerId, visit })
  for (const oldest of visits.keys()) {
    if (visits.size <= KEPT_VISITS) break
    visits.delete(oldest)
  }
}

// Signing in is a new history entry and can reload the page, so the reel is noted for the tab.
const SIGN_IN_NOTE = 'reels:sign-in'

/** On leaving Reels: if the person went to sign in (`pathname`), note the reel in view. */
export function noteSignIn(pathname: string, activeId: Id<'posts'> | null): void {
  if (pathname !== '/login' || activeId === null) return
  try {
    sessionStorage.setItem(SIGN_IN_NOTE, activeId)
  } catch {
    // Storage is off or full: after signing in, Reels starts from the top.
  }
}

/** Every visit forgets the note as it begins, so only the first one after signing in uses it. */
export function forgetSignIn(): void {
  try {
    sessionStorage.removeItem(SIGN_IN_NOTE)
  } catch {
    // Nothing could have been noted.
  }
}

/**
 * Where a visit starts: where this entry was left, else (signed in) at the reel the person
 * left to sign in. `returnTo` is only an id: ask whether they may see it before showing it.
 */
export function startVisit(entry: string, viewerId: ViewerId): { visit: ReelsVisit | null; returnTo: Id<'posts'> | null } {
  const visit = readVisit(entry, viewerId)
  if (visit !== null || viewerId === null) return { visit, returnTo: null }
  try {
    return { visit, returnTo: sessionStorage.getItem(SIGN_IN_NOTE) as Id<'posts'> | null }
  } catch {
    return { visit, returnTo: null }
  }
}
