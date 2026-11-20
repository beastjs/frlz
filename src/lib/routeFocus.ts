// Decides when a route change moves focus to the new page's heading (App.btsx).
// A user navigation does; the first load does not, and neither does a guard redirect
// made while the first load is still settling (signed-out visit to /settings → /login).
// A later redirect (signing in on /login sends you on) inherits "user navigation".

export interface RouteFocus {
  /** Call for every committed pathname. True when focus should move to the heading. */
  shown(pathname: string): boolean
  /** Call just before the guard redirects to `target` (a path, query allowed). */
  redirecting(target: string): void
  /** Call once the guard has made its first decision with a known session. */
  settle(): void
}

const pathnameOf = (target: string) => target.split(/[?#]/)[0] || '/'

export function createRouteFocus(initialPathname: string): RouteFocus {
  let shownPath = initialPathname
  let firstLoad = true
  let redirect: { pathname: string; focus: boolean } | null = null

  return {
    shown(pathname) {
      if (pathname === shownPath) return false
      shownPath = pathname
      if (redirect !== null && redirect.pathname === pathname) {
        const { focus } = redirect
        redirect = null
        return focus
      }
      redirect = null
      firstLoad = false
      return true
    },
    redirecting(target) {
      redirect = { pathname: pathnameOf(target), focus: !firstLoad }
    },
    settle() {
      firstLoad = false
    },
  }
}
