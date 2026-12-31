// A one-finger horizontal gesture shared by mobile tab strips. Keep ordinary
// vertical scrolling, pinch zoom and nested controls native.
import { useEffect, useEffectEvent } from 'octane'

const SWIPE_DISTANCE = 48
const AXIS_LOCK_DISTANCE = 12

export function adjacentTab<T>(tabs: readonly T[], current: T, dx: number, dy: number): T | undefined {
  const index = tabs.indexOf(current)
  if (index < 0 || Math.abs(dx) < SWIPE_DISTANCE || Math.abs(dx) < 1.5 * Math.abs(dy)) return
  return tabs[index + (dx < 0 ? 1 : -1)]
}

export function nestedTabGesture(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-photo-carousel], mux-player, video, input, textarea, select, [contenteditable], [role="slider"], [data-no-tab-swipe]') !== null
}

type Point = { identifier: number; clientX: number; clientY: number }

export function createTouchTabGesture() {
  let start: Point | null = null
  let horizontal = false
  return {
    start(point: Point | null) { start = point; horizontal = false },
    move(point: Point | null): boolean {
      if (!start || !point || point.identifier !== start.identifier) {
        start = null
        return false
      }
      const dx = Math.abs(point.clientX - start.clientX)
      const dy = Math.abs(point.clientY - start.clientY)
      if (!horizontal && dy > AXIS_LOCK_DISTANCE && dy >= dx) {
        start = null
        return false
      }
      if (dx > AXIS_LOCK_DISTANCE && dx >= dy * 1.5) horizontal = true
      return horizontal
    },
    end(point: Point | null): { dx: number; dy: number } | null {
      const origin = start
      start = null
      horizontal = false
      if (!origin || !point || point.identifier !== origin.identifier) return null
      return { dx: point.clientX - origin.clientX, dy: point.clientY - origin.clientY }
    },
  }
}

export function useTabSwipe<T>(
  area: { current: HTMLElement | null },
  tabs: readonly T[],
  current: T,
  onChange: (next: T) => void,
): void {
  const commit = useEffectEvent(({ dx, dy }: { dx: number; dy: number }) => {
    const next = adjacentTab(tabs, current, dx, dy)
    if (next === undefined) return false
    onChange(next)
    return true
  })
  useEffect(() => {
    const element = area.current
    if (!element) return
    const gesture = createTouchTabGesture()
    const start = (event: TouchEvent) => {
      gesture.start(event.touches.length === 1 && !event.defaultPrevented && !nestedTabGesture(event.target) ? event.touches[0] : null)
    }
    const move = (event: TouchEvent) => {
      // Claimed horizontal gestures must not activate a link/button as a trailing tap.
      if (gesture.move(event.touches.length === 1 ? event.touches[0] : null) && event.cancelable) event.preventDefault()
    }
    const end = (event: TouchEvent) => {
      const distance = gesture.end(event.touches.length === 0 ? event.changedTouches[0] ?? null : null)
      if (!distance || event.defaultPrevented) return
      const changed = commit(distance)
      if (changed && event.cancelable) event.preventDefault()
    }
    const cancel = () => gesture.start(null)
    element.addEventListener('touchstart', start, { passive: true })
    element.addEventListener('touchmove', move, { passive: false })
    element.addEventListener('touchend', end, { passive: false })
    element.addEventListener('touchcancel', cancel, { passive: true })
    return () => {
      element.removeEventListener('touchstart', start)
      element.removeEventListener('touchmove', move)
      element.removeEventListener('touchend', end)
      element.removeEventListener('touchcancel', cancel)
    }
  }, [area])
}
