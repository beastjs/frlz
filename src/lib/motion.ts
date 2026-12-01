// Small imperative animations (WAAPI: off the main thread, no library). Each respects
// prefers-reduced-motion: movement is dropped, and the state change itself still shows.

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

/**
 * A count that just changed rolls in from the direction it moved: up when it grew,
 * down when it shrank (200 ms, strong ease-out). State indication for follower counts,
 * which change a few times a visit at most. Reduced motion keeps a plain fade.
 */
export function rollCount(element: Element | null, direction: 1 | -1): void {
  if (element === null) return
  for (const running of element.getAnimations()) running.cancel()
  const from = prefersReducedMotion() ? { opacity: 0 } : { opacity: 0, transform: `translateY(${direction * 40}%)` }
  const to = prefersReducedMotion() ? { opacity: 1 } : { opacity: 1, transform: 'translateY(0)' }
  element.animate([from, to], { duration: 200, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' })
}

/**
 * Back to the top of the page: a smooth scroll, so you see where you went (the "new
 * posts" pill, tapping Home while on Home). Reduced motion jumps there instead.
 */
export function scrollToTop(): void {
  if (typeof window === 'undefined') return
  window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
}

/**
 * A glyph that just changed (the reaction you gave, the bookmark filling) comes in from
 * slightly small and faded: 150 ms on the strong ease-out, never from nothing. Feedback
 * for a tap; called only on a change, never on mount. Reduced motion keeps the fade.
 */
export function popIn(element: Element | null): void {
  if (element === null) return
  for (const running of element.getAnimations()) running.cancel()
  const from = prefersReducedMotion() ? { opacity: 0 } : { opacity: 0, transform: 'scale(0.9)' }
  const to = prefersReducedMotion() ? { opacity: 1 } : { opacity: 1, transform: 'scale(1)' }
  element.animate([from, to], { duration: 150, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' })
}
