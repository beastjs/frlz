// When a post was made, as a card shows it. `timeZone` is for tests; the app uses the
// browser's.

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

// Newer ICU puts a narrow no-break space before AM/PM; plain spaces read the same and
// compare predictably.
const plain = (text: string) => text.replace(/[  ]/g, ' ')

function year(at: number, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone }).format(at)
}

/** `now`, `5m`, `3h`, `2d`, then `Mar 4` (`Mar 4, 2025` in another year). */
export function relativePostTime(createdAt: number, now: number, timeZone?: string): string {
  const age = Math.max(0, now - createdAt)
  if (age < MINUTE) return 'now'
  if (age < HOUR) return `${Math.floor(age / MINUTE)}m`
  if (age < DAY) return `${Math.floor(age / HOUR)}h`
  if (age < 7 * DAY) return `${Math.floor(age / DAY)}d`
  const sameYear = year(createdAt, timeZone) === year(now, timeZone)
  return plain(
    new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }), timeZone }).format(createdAt),
  )
}

/** `Mar 4, 2026, 3:05 PM`: the tooltip on a card's time, and the post page. */
export function fullPostTime(createdAt: number, timeZone?: string): string {
  return plain(
    new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone }).format(createdAt),
  )
}
