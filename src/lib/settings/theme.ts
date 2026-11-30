import { useSyncExternalStore } from 'octane'

declare global {
  interface Window {
    // Initialized in the document head by public/theme.js.
    freshpicTheme: {
      isDark: () => boolean
      setDark: (dark: boolean) => void
      subscribe: (listener: () => void) => () => void
    }
  }
}

export function useDarkMode() {
  const { isDark, setDark, subscribe } = window.freshpicTheme
  return { darkMode: useSyncExternalStore(subscribe, isDark), setDarkMode: setDark }
}
