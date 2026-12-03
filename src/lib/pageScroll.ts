import Lenis from 'lenis'
import { useLayoutEffect } from 'octane'

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])

function pageScroll(): Lenis | undefined {
  return Lenis.get(document.documentElement)
}

function stopSmoothing(scroll: Lenis): void {
  if (!scroll.isSmooth) return
  scroll.stop()
  scroll.start()
}

/** Smooth wheel gestures along a scroll area's own axis. */
export function attachElementSmoothScroll(wrapper: HTMLElement, orientation: 'horizontal' | 'vertical'): () => void {
  let frame: number | undefined
  const tick = (time: number) => {
    if (scroll.prefersReducedMotion) stopSmoothing(scroll)
    scroll.raf(time)
    frame = scroll.isSmooth ? requestAnimationFrame(tick) : undefined
  }

  const scroll = new Lenis({
    wrapper,
    orientation,
    gestureOrientation: orientation,
    lerp: 0.18,
    autoResize: false,
    // Loading content can change the scroll range without resizing the wrapper.
    naiveDimensions: true,
    overscroll: false,
    virtualScroll: (gesture) => {
      const { event } = gesture
      if (event.type !== 'wheel' || event.defaultPrevented || !event.cancelable || event.ctrlKey || scroll.prefersReducedMotion) return false
      if (event.shiftKey && gesture.deltaX === 0) {
        gesture.deltaX = gesture.deltaY
        gesture.deltaY = 0
      }
      const horizontalGesture = Math.abs(gesture.deltaX) > Math.abs(gesture.deltaY)
      if (horizontalGesture !== (orientation === 'horizontal') || scroll.limit <= 0) return false
      if (frame === undefined) {
        scroll.raf(performance.now())
        frame = requestAnimationFrame(tick)
      }
      return true
    },
  })

  const stop = () => stopSmoothing(scroll)
  wrapper.addEventListener('pointerdown', stop)
  wrapper.addEventListener('keydown', stop)

  return () => {
    if (frame !== undefined) cancelAnimationFrame(frame)
    wrapper.removeEventListener('pointerdown', stop)
    wrapper.removeEventListener('keydown', stop)
    scroll.destroy()
  }
}

/** Keep list anchoring and jumps instant, even if a wheel gesture was in progress. */
export function jumpElementTo(element: HTMLElement, top: number): void {
  const scroll = Lenis.get(element)
  if (scroll) stopSmoothing(scroll)
  element.scrollTop = top
  scroll?.resize()
}

/** Drive wheel scroll on the document without changing the feed's scroll root. */
export function usePageSmoothScroll(enabled = true): void {
  useLayoutEffect(() => {
    if (!enabled) return
    const motion = window.matchMedia(REDUCED_MOTION)
    const root = document.documentElement
    const body = document.body
    const isLocked = () => root.hasAttribute('data-base-ui-scroll-locked') ||
      [root.style.overflowY, body.style.overflowY].some((overflow) => overflow === 'hidden' || overflow === 'clip')
    let dispose: (() => void) | undefined

    const syncPreference = () => {
      dispose?.()
      dispose = undefined
      if (motion.matches) return

      const scroll = new Lenis({
        autoRaf: true,
        autoResize: false,
        lerp: 0.18,
        allowNestedScroll: true,
        virtualScroll: ({ event, deltaX, deltaY }) =>
          !event.defaultPrevented && Math.abs(deltaY) >= Math.abs(deltaX) && !isLocked(),
      })

      // Refresh the scroll bounds as pages arrive. Lenis's default resize debounce can
      // leave the first wheel gesture clamped to the loading screen's height.
      const onResize = () => scroll.dimensions.resize()
      const dimensions = new ResizeObserver(onResize)
      dimensions.observe(root)

      // Let native scroll keys take over before the browser applies their default action.
      const onKeyDown = (event: KeyboardEvent) => {
        if (!event.defaultPrevented && SCROLL_KEYS.has(event.key)) stopSmoothing(scroll)
      }
      // Scrollbar drags and browser-initiated jumps can also interrupt an animation.
      const onScroll = () => {
        if (Math.abs(window.scrollY - scroll.animatedScroll) > 1) stopSmoothing(scroll)
      }
      const scrollLock = new MutationObserver(() => {
        if (isLocked()) stopSmoothing(scroll)
      })
      scrollLock.observe(root, { attributeFilter: ['style', 'data-base-ui-scroll-locked'] })
      scrollLock.observe(body, { attributeFilter: ['style'] })
      window.addEventListener('keydown', onKeyDown)
      window.addEventListener('resize', onResize)
      window.addEventListener('scroll', onScroll, { passive: true })

      dispose = () => {
        dimensions.disconnect()
        scrollLock.disconnect()
        window.removeEventListener('keydown', onKeyDown)
        window.removeEventListener('resize', onResize)
        window.removeEventListener('scroll', onScroll)
        scroll.destroy()
      }
    }
    syncPreference()
    motion.addEventListener('change', syncPreference)

    return () => {
      motion.removeEventListener('change', syncPreference)
      dispose?.()
    }
  }, [enabled])
}

export function isPageScrollSmoothing(): boolean {
  return pageScroll()?.isSmooth === true
}

/** History resets and feed anchor corrections need to take effect before paint. */
export function jumpPageTo(top: number): void {
  const scroll = pageScroll()
  if (scroll) stopSmoothing(scroll)
  window.scrollTo({ top, behavior: 'instant' })
  scroll?.resize()
}

/** Used by the active nav item and the feed's new-posts button. */
export function scrollToTop(): void {
  if (typeof window === 'undefined') return
  const scroll = pageScroll()
  if (scroll) scroll.scrollTo(0)
  else window.scrollTo({ top: 0, behavior: window.matchMedia(REDUCED_MOTION).matches ? 'instant' : 'smooth' })
}
