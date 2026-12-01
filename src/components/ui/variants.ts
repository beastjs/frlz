// Class recipes shared by components that look alike but render different elements
// (a Button and a Link styled as a button, for example).
import { cn } from '@/lib/utils'
import type { ClassValue } from 'clsx'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'special'
export type ButtonSize = 'sm' | 'md' | 'icon'

// Press feedback: a 150 ms scale to 0.97. Tailwind v4's hover: only fires on hover-capable pointers.
const BUTTON_BASE =
  'inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-sm font-medium ' +
  'outline-none transition-[transform,background-color,color,opacity] duration-150 ease-out ' +
  'focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background ' +
  'active:scale-[0.97] motion-reduce:active:scale-100 ' +
  'disabled:pointer-events-none disabled:opacity-50 data-[disabled]:pointer-events-none data-[disabled]:opacity-50 ' +
  'aria-busy:cursor-wait tracking-tight'

const BUTTON_VARIANTS = {
  primary: 'bg-accent font-[600] text-white hover:bg-accent/90',
  secondary: 'border border-border bg-surface-2 text-foreground hover:bg-surface-2/70',
  ghost: 'text-foreground hover:bg-surface-2',
  danger: 'bg-destructive text-destructive-foreground hover:bg-destructive/90',
  special: 'bg-[#c936cc] text-white'
} as const satisfies Record<ButtonVariant, string>

const BUTTON_SIZES = {
  sm: 'h-8 px-3 text-[13px]',
  md: 'h-10 px-4 text-sm',
  icon: 'size-10'
} as const satisfies Record<ButtonSize, string>

export function buttonClass(
  variant: ButtonVariant = 'primary',
  size: ButtonSize = 'md',
  ...extra: ClassValue[]
): string {
  return cn(BUTTON_BASE, BUTTON_VARIANTS[variant], BUTTON_SIZES[size], ...extra)
}

/** Text fields share one look: Input and Textarea. */
export const FIELD_CLASS =
  'w-full rounded-sm border border-border bg-surface px-3 text-sm text-foreground placeholder:text-muted-foreground ' +
  'outline-none transition-[border-color,box-shadow] duration-150 ease-out ' +
  'focus-visible:border-border focus-visible:ring-2 focus-visible:ring-border ' +
  'disabled:cursor-not-allowed disabled:opacity-50 ' +
  'aria-invalid:border-destructive aria-invalid:ring-destructive/30 data-[invalid]:border-destructive'

// Modal motion, shared by Dialog and ConfirmDialog: the popup scales from 0.96 and fades
// (200 ms in, 150 ms out, strong ease-out), centred because a modal is not anchored to a
// trigger. Reduced motion keeps the fade only.
export const DIALOG_BACKDROP_CLASS =
  'fixed inset-0 z-50 bg-black/60 transition-opacity duration-200 ease-out ' +
  'data-[starting-style]:opacity-0 data-[ending-style]:opacity-0 data-[ending-style]:duration-150'

export const DIALOG_POPUP_CLASS =
  'fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-md border border-border bg-surface p-5 text-foreground shadow-2xl outline-none ' +
  'transition-[opacity,scale] duration-200 ease-out data-[starting-style]:scale-[0.96] data-[starting-style]:opacity-0 ' +
  'data-[ending-style]:scale-[0.96] data-[ending-style]:opacity-0 data-[ending-style]:duration-150 ' +
  'motion-reduce:transition-opacity motion-reduce:data-[starting-style]:scale-100 motion-reduce:data-[ending-style]:scale-100'

// A list row that leaves (an answered request, an unblocked account) folds its height to
// zero while it fades (200 ms, strong ease-out), so the rows below slide up instead of
// jumping; set `data-leaving` to start it. Reduced motion keeps the fade only. New rows
// fade in. Put the row's content in a `min-h-0 overflow-hidden` child.
export const LEAVING_ROW_CLASS =
  'grid grid-rows-[1fr] opacity-100 transition-[grid-template-rows,opacity] duration-200 ease-out starting:opacity-0 ' +
  'data-[leaving]:grid-rows-[0fr] data-[leaving]:opacity-0 motion-reduce:transition-opacity'

/** LEAVING_ROW_CLASS without the fade-in, for lists that decide themselves which rows enter (lib/enteringRows.ts). */
export const FOLDING_ROW_CLASS =
  'grid grid-rows-[1fr] opacity-100 transition-[grid-template-rows,opacity] duration-200 ease-out ' +
  'data-[leaving]:grid-rows-[0fr] data-[leaving]:opacity-0 motion-reduce:transition-opacity'

// Menus (⋯ menus, the account menu): scale from the trigger and fade, 150 ms in, 100 ms
// out. Highlight is instant: menus are used many times a day.
export const MENU_POPUP_CLASS =
  'min-w-52 origin-(--transform-origin) rounded-md border border-border bg-surface p-1 text-foreground shadow-xl outline-none ' +
  'transition-[opacity,scale] duration-150 ease-out data-[starting-style]:scale-[0.96] data-[starting-style]:opacity-0 ' +
  'data-[ending-style]:scale-[0.96] data-[ending-style]:opacity-0 data-[ending-style]:duration-100 ' +
  'motion-reduce:transition-opacity motion-reduce:data-[starting-style]:scale-100 motion-reduce:data-[ending-style]:scale-100'

export const MENU_ITEM_CLASS =
  'flex h-11 cursor-default select-none items-center gap-2.5 rounded-sm px-3 text-sm outline-none data-[highlighted]:bg-surface-2'
