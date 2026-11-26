// How the reaction picker opens and closes: resting the mouse on the bar (hover intent: a
// preview that never moves focus), holding a finger on Like (long press), or the smiley
// button (click, keyboard, screen reader), which Base UI's Popover handles. See picker.ts
// for the focus and close rules.
import { useEffect, useRef, useState } from 'octane'
import { ignoredClose, pickerFocus, type PickerOpener, type PickerOpening } from './picker'

/** Rest the mouse this long on the bar to open the picker. */
const HOVER_OPEN_MS = 450
/** Leave the bar and picker this long to close it (time to cross the gap between them). */
const HOVER_CLOSE_MS = 250
/** Hold a finger this long on Like to open the picker instead of liking. */
const LONG_PRESS_MS = 450
/** A finger moving further than this (px) is scrolling, not holding. */
const MOVE_TOLERANCE = 10
/** A click this long after a long press opened the picker is a new tap, not its release. */
const LONG_PRESS_CLICK_MS = 1000

type Timer = ReturnType<typeof setTimeout> | undefined

export interface ReactionPicker {
  open: boolean
  /** How it opened (null while closed). */
  openedBy: PickerOpener | null
  /** For Popover.Popup: hover opens take and give back no focus. */
  focus: { initial: boolean; final: boolean }
  /** For Popover.Root's onOpenChange. */
  onOpenChange: (open: boolean, details?: { reason?: string }) => void
  /** Closes it after a pick. */
  close: () => void
  /** On the bar and the picker's popup: hover intent (mouse only). */
  hover: { onPointerEnter: (event: PointerEvent) => void; onPointerLeave: (event: PointerEvent) => void }
  /** On the Like button: long press (touch and pen); any press cancels a pending hover open. */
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
  // Kept after closing, so the close itself still knows how it opened (focus rules).
  const [opening, setOpening] = useState<PickerOpening & { open: boolean }>({ open: false, by: 'trigger', at: 0, releaseSeen: false })
  const timers = useRef<{ open: Timer; close: Timer; press: Timer }>({ open: undefined, close: undefined, press: undefined })
  const pressStart = useRef<{ x: number; y: number } | null>(null)
  const longPressedAt = useRef<number | null>(null)

  useEffect(() => {
    const pending = timers.current
    return () => {
      clearTimeout(pending.open)
      clearTimeout(pending.close)
      clearTimeout(pending.press)
    }
  }, [])

  const openBy = (by: PickerOpener) => {
    clearTimeout(timers.current.open)
    clearTimeout(timers.current.close)
    setOpening({ open: true, by, at: performance.now(), releaseSeen: false })
  }

  const close = () => {
    clearTimeout(timers.current.open)
    clearTimeout(timers.current.close)
    setOpening((current) => (current.open ? { ...current, open: false } : current))
  }

  const cancelPress = () => {
    clearTimeout(timers.current.press)
    pressStart.current = null
  }

  const open = opening.open
  return {
    open,
    openedBy: open ? opening.by : null,
    focus: pickerFocus(opening.by),
    onOpenChange: (next, details) => {
      const reason = details?.reason
      if (next) {
        if (!open) openBy('trigger')
        return
      }
      if (!open) return
      if (ignoredClose(opening, reason, performance.now())) {
        setOpening({ ...opening, releaseSeen: true })
        return
      }
      // The smiley pressed while a hover preview shows: you meant to open it, so keep it and
      // make it deliberate (ReactionBar moves focus in).
      if (opening.by === 'hover' && reason === 'trigger-press') {
        setOpening({ ...opening, by: 'trigger' })
        return
      }
      close()
    },
    close,
    hover: {
      onPointerEnter: (event) => {
        if (event.pointerType !== 'mouse') return
        clearTimeout(timers.current.close)
        if (!open) timers.current.open = setTimeout(() => openBy('hover'), HOVER_OPEN_MS)
      },
      onPointerLeave: (event) => {
        if (event.pointerType !== 'mouse') return
        clearTimeout(timers.current.open)
        // Only a preview closes when the mouse leaves; one you opened on purpose stays.
        if (open && opening.by === 'hover') timers.current.close = setTimeout(close, HOVER_CLOSE_MS)
      },
    },
    press: {
      onPointerDown: (event) => {
        // A press on Like is a tap, not a rest: no preview after it.
        clearTimeout(timers.current.open)
        if (event.pointerType === 'mouse') return
        longPressedAt.current = null
        pressStart.current = { x: event.clientX, y: event.clientY }
        clearTimeout(timers.current.press)
        timers.current.press = setTimeout(() => {
          pressStart.current = null
          longPressedAt.current = performance.now()
          openBy('press')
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
        if (longPressedAt.current !== null || pressStart.current !== null) event.preventDefault()
      },
    },
    consumeLongPress: () => {
      clearTimeout(timers.current.open)
      const at = longPressedAt.current
      longPressedAt.current = null
      // Some browsers send no click after a long press: then a later tap must still count.
      return at !== null && performance.now() - at < LONG_PRESS_CLICK_MS
    },
  }
}
