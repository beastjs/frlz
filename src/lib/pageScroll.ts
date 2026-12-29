import Lenis from 'lenis'
import { useLayoutEffect } from 'octane'

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])
const MOUSE_DRAG_THRESHOLD = 5

function pageScroll(): Lenis | undefined {
  return Lenis.get(document.documentElement)
}

function stopSmoothing(scroll: Lenis): void {
  if (!scroll.isSmooth) return
  scroll.stop()
  scroll.start()
}

/** Let an explicit scroll action take over from a wheel gesture. */
export function stopElementSmoothScroll(element: HTMLElement): void {
  const scroll = Lenis.get(element)
  if (scroll) stopSmoothing(scroll)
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

/** Drag a horizontal scroller with the primary mouse button while keeping clicks on its contents. */
export function attachMouseDragScroll(wrapper: HTMLElement, onDragEnd: (distance: number, scrolled: number) => void): () => void {
  let startLeft = 0
  return attachHorizontalMouseDrag(wrapper, {
    canStart(event) {
      if (wrapper.scrollWidth <= wrapper.clientWidth) return false
      if (event.target === wrapper && event.offsetY >= wrapper.clientHeight) return false
      // Take over from the current position if a smooth snap is in progress.
      startLeft = wrapper.scrollLeft
      wrapper.scrollTo({ left: startLeft, behavior: 'instant' })
      return true
    },
    onMove(dx) { wrapper.scrollLeft = startLeft - dx },
    onEnd(dx) { onDragEnd(-dx, wrapper.scrollLeft - startLeft) },
  })
}

/** Capture only horizontal mouse drags. Distances follow the pointer, positive to the right. */
export function attachHorizontalMouseDrag(wrapper: HTMLElement, drag: {
  canStart(event: PointerEvent): boolean
  onMove?(dx: number): void
  onEnd(dx: number, dy: number): void
}): () => void {
  let endDrag: VoidFunction | undefined
  let suppressClick = false

  const start = (event: PointerEvent) => {
    if (endDrag !== undefined) return
    suppressClick = false
    if (event.pointerType !== 'mouse' || event.button !== 0 || event.defaultPrevented) return
    if (!drag.canStart(event)) return

    const { pointerId, clientX, clientY } = event
    let dx = 0
    let dy = 0
    let dragging = false
    const controller = new AbortController()
    const options = { signal: controller.signal }
    const finish = (settle: boolean) => {
      controller.abort()
      endDrag = undefined
      // Keep native snap points disabled while calculating and starting the settle.
      if (settle && dragging) drag.onEnd(dx, dy)
      wrapper.removeAttribute('data-dragging')
      if (wrapper.hasPointerCapture(pointerId)) wrapper.releasePointerCapture(pointerId)
    }
    const endPointer = (event: PointerEvent) => {
      if (event.pointerId === pointerId) finish(event.type === 'pointerup')
    }
    const move = (event: PointerEvent) => {
      if (event.pointerId !== pointerId) return
      if ((event.buttons & 1) === 0) {
        finish(false)
        return
      }
      dx = event.clientX - clientX
      dy = event.clientY - clientY
      if (!dragging) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < MOUSE_DRAG_THRESHOLD) return
        if (Math.abs(dy) > Math.abs(dx)) return finish(false)
        dragging = true
        suppressClick = true
        wrapper.setPointerCapture(pointerId)
        wrapper.setAttribute('data-dragging', '')
      }
      event.preventDefault()
      drag.onMove?.(dx)
    }

    endDrag = () => finish(false)
    window.addEventListener('pointermove', move, options)
    window.addEventListener('pointerup', endPointer, options)
    window.addEventListener('pointercancel', endPointer, options)
    window.addEventListener('blur', () => finish(false), options)
    wrapper.addEventListener('lostpointercapture', endPointer, options)
  }

  const preventImageDrag = (event: DragEvent) => {
    if (endDrag !== undefined) event.preventDefault()
  }
  const click = (event: MouseEvent) => {
    // Capture the trailing click before either the photo trigger or its enclosing post sees it.
    if (!suppressClick || event.detail === 0) return
    suppressClick = false
    event.preventDefault()
    event.stopPropagation()
  }

  wrapper.addEventListener('pointerdown', start)
  wrapper.addEventListener('dragstart', preventImageDrag)
  wrapper.addEventListener('click', click, true)
  return () => {
    endDrag?.()
    wrapper.removeEventListener('pointerdown', start)
    wrapper.removeEventListener('dragstart', preventImageDrag)
    wrapper.removeEventListener('click', click, true)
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
