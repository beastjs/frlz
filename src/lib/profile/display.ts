// How profile fields read on screen.

/** A website as people say it: `ana.example/work`, not `https://www.ana.example/work`. */
export function displayUrl(website: string): string {
  const bare = website.replace(/^https:\/\//i, '').replace(/^www\./i, '')
  const slash = bare.indexOf('/')
  return slash === bare.length - 1 ? bare.slice(0, -1) : bare
}
