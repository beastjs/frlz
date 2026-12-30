import { useEffect, useEffectEvent } from 'octane'
import { attachHorizontalMouseDrag, jumpPageTo } from '@/lib/pageScroll'
import { createTabWheel } from '@/lib/profile/tabs'

/** A deliberate horizontal tab gesture, never wrapping at either end. */
export function adjacentTab<T extends string>(tabs: readonly T[], current: T, dx: number, dy: number): T | undefined {
  if (Math.abs(dx) < 48 || Math.abs(dx) < 1.5 * Math.abs(dy)) return undefined
  const index = tabs.indexOf(current)
  return index < 0 ? undefined : tabs[index + (dx < 0 ? 1 : -1)]
}

function nestedGesture(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-photo-carousel], mux-player, video, input, textarea, select, [contenteditable], [role="slider"]') !== null
}

// Same touch, mouse and trackpad vocabulary as ProfileTabs, without changing
// ProfileTabs while the unified swipe refinement is developed independently.
export function useTabSwipe<T extends string>(
  areaRef: { current: HTMLElement | null },
  tabs: readonly T[],
  current: T,
  onChange: (next: T) => void,
) {
  const swipe = useEffectEvent((dx: number, dy: number) => {
    const next = adjacentTab(tabs, current, dx, dy)
    if (next === undefined) return false
    const top = areaRef.current?.getBoundingClientRect().top ?? 0
    if (top < 0) jumpPageTo(window.scrollY + top)
    onChange(next)
    return true
  })

  useEffect(() => {
    const element = areaRef.current
    if (element === null) return
    let start: Touch | null = null
    const begin = (event: TouchEvent) => {
      start = event.touches.length === 1 && !event.defaultPrevented && !nestedGesture(event.target) ? event.touches[0] : null
    }
    const track = (event: TouchEvent) => {
      if (!start) return
      if (event.touches.length !== 1) { start = null; return }
      const touch = event.touches[0]
      const y = Math.abs(touch.clientY - start.clientY)
      if (y > 10 && y > Math.abs(touch.clientX - start.clientX)) start = null
    }
    const finish = (event: TouchEvent) => {
      const origin = start
      start = null
      const end = event.changedTouches[0]
      if (!origin || event.touches.length || end?.identifier !== origin.identifier || event.defaultPrevented) return
      if (swipe(end.clientX - origin.clientX, end.clientY - origin.clientY) && event.cancelable) event.preventDefault()
    }
    const cancel = () => { start = null }

    const turn = createTabWheel()
    const wheel = (event: WheelEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || nestedGesture(event.target)) return
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? element.clientWidth : 1
      const distance = turn(event.deltaX * unit, event.deltaY * unit, event.timeStamp)
      if (distance === null) return
      if (event.cancelable) event.preventDefault()
      if (distance !== 0) swipe(distance, 0)
    }

    element.addEventListener('touchstart', begin, { passive: true })
    element.addEventListener('touchmove', track, { passive: true })
    element.addEventListener('touchend', finish, { passive: false })
    element.addEventListener('touchcancel', cancel, { passive: true })
    element.addEventListener('wheel', wheel, { passive: false })
    const detachDrag = attachHorizontalMouseDrag(element, {
      canStart(event) {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || nestedGesture(event.target)) return false
        return !(event.target instanceof Element && event.target.closest('article p'))
      },
      onEnd: (dx, dy) => swipe(dx, dy),
    })
    return () => {
      detachDrag()
      element.removeEventListener('touchstart', begin)
      element.removeEventListener('touchmove', track)
      element.removeEventListener('touchend', finish)
      element.removeEventListener('touchcancel', cancel)
      element.removeEventListener('wheel', wheel)
    }
  }, [])
}
