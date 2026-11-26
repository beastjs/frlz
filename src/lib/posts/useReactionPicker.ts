// When the reaction picker opens without its own button: resting the mouse on the bar
// (hover intent), or holding a finger on the Like button (long press). Its button (the
// smiley) opens it by click, keyboard and screen reader, through Base UI's Menu.
import { useEffect, useRef, useState } from 'octane'

/** Rest the mouse this long on the bar to open the picker. */
const HOVER_OPEN_MS = 450
/** Leave the bar and picker this long to close it (time to cross the gap between them). */
const HOVER_CLOSE_MS = 250
/** Hold a finger this long on Like to open the picker instead of liking. */
const LONG_PRESS_MS = 450
/** A finger moving further than this (px) is scrolling, not holding. */
const MOVE_TOLERANCE = 10
/** The finger's release right after a long press opens the picker is not a tap outside it. */
const RELEASE_GRACE_MS = 400
/** A click this long after a long press opened the picker is a new tap, not its release. */
const LONG_PRESS_CLICK_MS = 1000

type Timer = ReturnType<typeof setTimeout> | undefined

export interface ReactionPicker {
  open: boolean
  /** For Menu.Root's onOpenChange: ignores the release that ends a long press. */
  onOpenChange: (open: boolean) => void
  /** On the bar and the picker's popup: hover intent (mouse only). */
  hover: { onPointerEnter: (event: PointerEvent) => void; onPointerLeave: (event: PointerEvent) => void }
  /** On the Like button: long press (touch and pen). */
  press: {
    onPointerDown: (event: PointerEvent) => void
    onPointerMove: (event: PointerEvent) => void
    onPointerUp: () => void
    onPointerCancel: () => void
    onContextMenu: (event: Event) => void
  }
  /** Call first in Like's click handler: true when the click ends a long press (skip the like). */
  consumeLongPress: () => boolean
}

export function useReactionPicker(): ReactionPicker {
  const [open, setOpen] = useState(false)
  const timers = useRef<{ open: Timer; close: Timer; press: Timer }>({ open: undefined, close: undefined, press: undefined })
  const pressStart = useRef<{ x: number; y: number } | null>(null)
  const longPressed = useRef(false)
  const openedByPressAt = useRef(0)

  useEffect(() => {
    const pending = timers.current
    return () => {
      clearTimeout(pending.open)
      clearTimeout(pending.close)
      clearTimeout(pending.press)
    }
  }, [])

  const cancelPress = () => {
    clearTimeout(timers.current.press)
    pressStart.current = null
  }

  return {
    open,
    onOpenChange: (next) => {
      if (!next && performance.now() - openedByPressAt.current < RELEASE_GRACE_MS) return
      clearTimeout(timers.current.open)
      setOpen(next)
    },
    hover: {
      onPointerEnter: (event) => {
        if (event.pointerType !== 'mouse') return
        clearTimeout(timers.current.close)
        if (!open) timers.current.open = setTimeout(() => setOpen(true), HOVER_OPEN_MS)
      },
      onPointerLeave: (event) => {
        if (event.pointerType !== 'mouse') return
        clearTimeout(timers.current.open)
        if (open) timers.current.close = setTimeout(() => setOpen(false), HOVER_CLOSE_MS)
      },
    },
    press: {
      onPointerDown: (event) => {
        if (event.pointerType === 'mouse') return
        longPressed.current = false
        pressStart.current = { x: event.clientX, y: event.clientY }
        clearTimeout(timers.current.press)
        timers.current.press = setTimeout(() => {
          pressStart.current = null
          longPressed.current = true
          openedByPressAt.current = performance.now()
          setOpen(true)
        }, LONG_PRESS_MS)
      },
      onPointerMove: (event) => {
        const start = pressStart.current
        if (start !== null && Math.hypot(event.clientX - start.x, event.clientY - start.y) > MOVE_TOLERANCE) cancelPress()
      },
      onPointerUp: cancelPress,
      onPointerCancel: cancelPress,
      // A held finger would otherwise bring up the browser's menu (or select text).
      onContextMenu: (event) => {
        if (longPressed.current || pressStart.current !== null) event.preventDefault()
      },
    },
    consumeLongPress: () => {
      // Some browsers send no click after a long press: then a later tap must still count.
      const was = longPressed.current && performance.now() - openedByPressAt.current < LONG_PRESS_CLICK_MS
      longPressed.current = false
      return was
    },
  }
}
