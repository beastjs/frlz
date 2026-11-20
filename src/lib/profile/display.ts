// How profile fields read on screen.

/** Up to two initials for an avatar without a photo: "Ana Lima" → "AL". */
export function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('')
}

/** A website as people say it: `ana.example/work`, not `https://www.ana.example/work`. */
export function displayUrl(website: string): string {
  const bare = website.replace(/^https:\/\//i, '').replace(/^www\./i, '')
  const slash = bare.indexOf('/')
  return slash === bare.length - 1 ? bare.slice(0, -1) : bare
}
