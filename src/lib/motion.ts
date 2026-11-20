// Small imperative animations (WAAPI: off the main thread, no library). Each respects
// prefers-reduced-motion by doing nothing: the state change itself still shows.

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * A short horizontal shake: "that didn't work". Feedback on a failed form submit, which
 * happens rarely, so it can afford a little motion. Calling it again restarts it.
 */
export function shake(element: Element | null): void {
  if (element === null || prefersReducedMotion()) return
  for (const running of element.getAnimations()) running.cancel()
  element.animate(
    [
      { transform: 'translateX(0)' },
      { transform: 'translateX(-6px)' },
      { transform: 'translateX(5px)' },
      { transform: 'translateX(-3px)' },
      { transform: 'translateX(2px)' },
      { transform: 'translateX(0)' },
    ],
    { duration: 300, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
  )
}
