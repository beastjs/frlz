// A tab left open across a release: the code of pages it hasn't opened yet is gone from the
// site, so the next one fails, and asking again can't help. Reloading at the new address
// lands on the new release. It happens by itself once per release, and only when nothing
// unsent would be lost.

/** What became of it: reloading now, a reload that's the person's call, or an ordinary failure. */
export type Recovery = 'reload' | 'unsaved' | 'ask' | 'failed'

export interface ReleasePage {
  /** The scripts this tab runs. */
  running(): string[]
  /** The scripts the site serves now; null when it can't be reached. */
  latest(): Promise<string[] | null>
  /** The release this tab last reloaded for. */
  tried(): string | null
  /** False when it can't be kept, so a reload could repeat. */
  remember(release: string): boolean
  unsaved(): boolean
  reload(): void
}

/** The bundler's error for a code file that didn't load. */
export function isMissingCode(error: unknown): boolean {
  return error instanceof Error && error.name === 'ChunkLoadError'
}

/** Handles a page whose code is missing. `signal` aborts when the person goes elsewhere. */
export async function recoverRelease(page: ReleasePage, signal: AbortSignal): Promise<Recovery> {
  const latest = await page.latest()
  if (signal.aborted || latest === null) return 'failed'
  const running = new Set(page.running())
  if (latest.every((script) => running.has(script))) return 'failed'
  if (page.unsaved()) return 'unsaved'
  const release = latest.join(' ')
  if (page.tried() === release || !page.remember(release)) return 'ask'
  page.reload()
  return 'reload'
}

const TRIED_KEY = 'super-crush:reloaded-for'
const LATEST_TIMEOUT_MS = 5_000

const scriptsOf = (html: Document): string[] => [...html.scripts].map((script) => script.src).filter((src) => src !== '')

// A dialog can keep what was put in it while closed (the composer's draft), so anything
// entered in one counts as unsent until the tab is reloaded.
let enteredInDialog = false

/** Called once at startup: notices text, files and drops in dialogs. */
export function watchUnsaved(): void {
  const entered = (event: Event) => {
    if (event.target instanceof Element && event.target.closest('[role=dialog]') !== null) enteredInDialog = true
  }
  for (const type of ['input', 'drop']) window.addEventListener(type, entered, { capture: true, passive: true })
}

export const releasePage: ReleasePage = {
  running: () => scriptsOf(document),
  latest: async () => {
    try {
      const response = await fetch('/', { cache: 'no-store', signal: AbortSignal.timeout(LATEST_TIMEOUT_MS) })
      return response.ok ? scriptsOf(new DOMParser().parseFromString(await response.text(), 'text/html')) : null
    } catch {
      return null
    }
  },
  tried: () => {
    try {
      return sessionStorage.getItem(TRIED_KEY)
    } catch {
      return null
    }
  },
  remember: (release) => {
    try {
      sessionStorage.setItem(TRIED_KEY, release)
      return true
    } catch {
      return false
    }
  },
  // Whatever would make the browser ask before leaving (a post or a change on its way) says so here too.
  unsaved: () => enteredInDialog || !window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
  reload: () => window.location.reload(),
}
