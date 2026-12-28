// What a key press does on Reels, given what has the focus.

/** `control`: a button or link, which Space belongs to. `overlay`: a dialog or menu is open. */
export type KeyPlace = 'page' | 'control' | 'text' | 'overlay'

export type ReelKey = 'next' | 'previous' | 'toggle'

export function reelKey(
  event: { key: string; defaultPrevented: boolean; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean },
  on: KeyPlace,
): ReelKey | null {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return null
  if (on === 'text' || on === 'overlay') return null
  switch (event.key) {
    case 'ArrowDown':
      return 'next'
    case 'ArrowUp':
      return 'previous'
    case ' ':
      return on === 'control' ? null : 'toggle'
    default:
      return null
  }
}

// Base UI marks its open popups. Toasts are dialogs to it too, but they don't take over the page.
const OPEN_OVERLAY = ':is([role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"])[data-open]:not(.fp-toast)'

export function keyPlace(target: EventTarget | null): KeyPlace {
  if (document.querySelector(OPEN_OVERLAY) !== null) return 'overlay'
  if (!(target instanceof HTMLElement)) return 'page'
  if (target.isContentEditable || target.closest('input, textarea, select') !== null) return 'text'
  return target.closest('a[href], button, summary, [role="button"], [role="menuitem"]') !== null ? 'control' : 'page'
}
