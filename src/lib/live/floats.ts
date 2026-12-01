// Floating reactions (Task 18): an emoji rises from its button and fades. Drawn
// imperatively into a layer the bar owns, so a burst re-renders nothing.
//
// Motion (animate skill): ambient state of the room, seen often, so it stays light.
// - transform and opacity only, on WAAPI (off the main thread, no library);
// - each float is independent: a new one never restarts or retargets another, and the
//   whole layer can be cancelled at any moment (`clearFloats`);
// - a randomised path (floatMotion): 140-200 px up, up to 28 px sideways, a slight turn,
//   1.3-1.7 s; it starts at 80-90 % size, never from nothing;
// - two effects, each `linear` with the easing per keyframe: the rise on the strong
//   ease-out (it leaves the pill fast and slows as it climbs), the opacity on `ease`
//   (in over the first 12 %, out over the last 40 %);
// - at most FLOATS_MAX at once (the caller asks floatsToSpawn), the rest dropped; each
//   is removed when done, with a timer backstop so a stalled one can't hold a place;
// - none at all under prefers-reduced-motion, or while the tab is hidden (and the bar
//   clears what's left when the tab hides).
import { emojiOf, floatMotion, type LiveReactionType } from './reactions'

const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)'
/** easeOutSine (easings.net): a gentle slow-down for the rise. */
const EASE_OUT_SINE = 'cubic-bezier(0.61, 1, 0.88, 1)'

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** Whether floats may be drawn now. */
export function floatsAllowed(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'visible' && !prefersReducedMotion()
}

/** How many floats the layer is showing (or waiting to start). */
export function activeFloats(layer: HTMLElement | null): number {
  return layer?.childElementCount ?? 0
}

/** Starts one float of `type` rising from `x` (px from the layer's left), after `delay` ms. */
export function spawnFloat(layer: HTMLElement, type: LiveReactionType, x: number, delay = 0): void {
  const motion = floatMotion()
  const float = document.createElement('span')
  float.textContent = emojiOf(type)
  float.setAttribute('aria-hidden', 'true')
  Object.assign(float.style, {
    position: 'absolute',
    bottom: '0',
    left: `${x}px`,
    width: '28px',
    marginLeft: '-14px',
    textAlign: 'center',
    fontSize: '24px',
    lineHeight: '1',
    opacity: '0',
    pointerEvents: 'none',
    userSelect: 'none',
    willChange: 'transform, opacity',
  } satisfies Partial<CSSStyleDeclaration>)
  layer.append(float)
  const timing = { duration: motion.duration, delay, easing: 'linear', fill: 'both' } as const
  const rise = float.animate(
    [
      // easeOutSine: still climbing while it fades, so it never hangs at the top.
      { transform: `translate(0, 0) rotate(0deg) scale(${motion.startScale})`, easing: EASE_OUT_SINE },
      { transform: `translate(${motion.drift}px, ${-motion.rise}px) rotate(${motion.turn}deg) scale(0.95)` },
    ],
    timing,
  )
  float.animate(
    [
      // In fast, then an even fade over the last third while it still rises.
      { opacity: 0, easing: EASE_OUT },
      { opacity: 1, offset: 0.08 },
      { opacity: 1, offset: 0.62, easing: 'linear' },
      { opacity: 0 },
    ],
    timing,
  )
  // Removed when it finishes, and by a timer as a backstop: a browser that stops
  // advancing animations (an occluded window) must not leave floats holding the cap.
  const remove = () => {
    clearTimeout(backstop)
    float.remove()
  }
  const backstop = setTimeout(remove, delay + motion.duration + 250)
  rise.finished.then(remove, remove)
}

/** Stops and removes every float at once. */
export function clearFloats(layer: HTMLElement | null): void {
  if (layer === null) return
  for (const float of [...layer.children]) {
    for (const animation of float.getAnimations()) animation.cancel()
    float.remove()
  }
}
