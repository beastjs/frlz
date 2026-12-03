import { useSyncExternalStore } from 'octane'

// Match the shell's Tailwind lg breakpoint.
const QUERY = '(min-width: 64rem)'
const visible = () => window.matchMedia(QUERY).matches
const hidden = () => false

function subscribeVisibility(onChange: () => void) {
  const media = window.matchMedia(QUERY)
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}

export function useDesktopRail(): boolean {
  return useSyncExternalStore(subscribeVisibility, visible, hidden)
}
