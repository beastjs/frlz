// The reaction picker's rules that don't need a DOM: how it may move focus, which close
// to ignore, and arrow-key movement between its six reactions.

/** How the picker opened: resting the mouse on the bar, a long press on Like, or the smiley button (click or keyboard). */
export type PickerOpener = 'hover' | 'press' | 'trigger'

/** The finger's release right after a long press opens the picker is not a tap outside it. */
export const PRESS_RELEASE_GRACE_MS = 400

/**
 * Where focus goes. A hover is a preview: it never takes focus from what you were doing
 * (you may be typing) nor moves it on close. The smiley button and a long press are
 * deliberate: focus goes to the reactions and comes back to the button.
 */
export function pickerFocus(by: PickerOpener): { initial: boolean; final: boolean } {
  const deliberate = by !== 'hover'
  return { initial: deliberate, final: deliberate }
}

export interface PickerOpening {
  by: PickerOpener
  /** When it opened (performance.now()). */
  at: number
  /** The release after a long press was already let through once. */
  releaseSeen: boolean
}

/**
 * Whether to ignore a request to close: only the first outside press right after a long
 * press opened it (the lifting finger). Picking, Escape and later taps outside close it.
 */
export function ignoredClose(opening: PickerOpening, reason: string | undefined, now: number): boolean {
  return opening.by === 'press' && !opening.releaseSeen && reason === 'outside-press' && now - opening.at < PRESS_RELEASE_GRACE_MS
}

/** The radio to move to for `key` (arrows wrap, Home, End), or null when the key isn't one of these. */
export function radioIndexAfterKey(key: string, index: number, count: number): number | null {
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return (index + 1) % count
    case 'ArrowLeft':
    case 'ArrowUp':
      return (index - 1 + count) % count
    case 'Home':
      return 0
    case 'End':
      return count - 1
    default:
      return null
  }
}
