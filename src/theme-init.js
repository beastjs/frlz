// Load before first paint so a saved theme is ready before the app mounts.
(() => {
  const key = 'super-crush:theme'
  const system = window.matchMedia('(prefers-color-scheme: dark)')
  const root = document.documentElement
  const colorScheme = document.querySelector('meta[name="color-scheme"]')
  const themeColor = document.querySelector('meta[name="theme-color"]')
  const changes = new EventTarget()

  function readPreference() {
    try {
      const value = localStorage.getItem(key)
      return value === 'dark' || value === 'light' ? value : null
    } catch {
      return null
    }
  }

  let preference = readPreference()

  function apply() {
    const dark = preference === null ? system.matches : preference === 'dark'
    root.classList.toggle('dark', dark)
    colorScheme.content = dark ? 'dark' : 'light'
    themeColor.content = dark ? '#0e0e0e' : '#ffffff'
    changes.dispatchEvent(new Event('change'))
  }

  window.superCrushTheme = {
    isDark: () => root.classList.contains('dark'),
    setDark(dark) {
      preference = dark ? 'dark' : 'light'
      try {
        localStorage.setItem(key, preference)
      } catch {
        // Storage can be blocked. Keep the choice for this page.
      }
      apply()
    },
    subscribe(listener) {
      changes.addEventListener('change', listener)
      return () => changes.removeEventListener('change', listener)
    },
  }

  apply()
  system.addEventListener('change', apply)
  window.addEventListener('storage', (event) => {
    if (event.key !== null && event.key !== key) return
    if (event.storageArea !== localStorage) return
    preference = readPreference()
    apply()
  })
})()
