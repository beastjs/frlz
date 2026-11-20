// The profile page's content tabs.

export type ProfileTabValue = 'posts' | 'live' | 'replays'

/** The chosen tab, or Posts once you move on to another profile (`/u/a` → `/u/b`). */
export function profileTab(state: { username: string; tab: ProfileTabValue }, username: string): ProfileTabValue {
  return state.username === username ? state.tab : 'posts'
}
