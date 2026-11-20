// Class recipes shared by components that look alike but render different elements
// (a Button and a Link styled as a button, for example).
import type { ClassValue } from 'clsx'
import { cn } from '@/lib/utils'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
export type ButtonSize = 'sm' | 'md' | 'icon'

// Press feedback: a 150 ms scale to 0.97. Tailwind v4's hover: only fires on hover-capable pointers.
const BUTTON_BASE =
  'inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-sm font-medium ' +
  'outline-none transition-[transform,background-color,color,opacity] duration-150 ease-out ' +
  'focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background ' +
  'active:scale-[0.97] motion-reduce:active:scale-100 ' +
  'disabled:pointer-events-none disabled:opacity-50 data-[disabled]:pointer-events-none data-[disabled]:opacity-50 ' +
  'aria-busy:cursor-wait'

const BUTTON_VARIANTS = {
  primary: 'bg-accent text-accent-foreground hover:bg-accent/90',
  secondary: 'border border-border bg-surface-2 text-foreground hover:bg-surface-2/70',
  ghost: 'text-foreground hover:bg-surface-2',
  danger: 'bg-destructive text-white hover:bg-destructive/90',
} as const satisfies Record<ButtonVariant, string>

const BUTTON_SIZES = {
  sm: 'h-8 px-3 text-[13px]',
  md: 'h-10 px-4 text-sm',
  icon: 'size-10',
} as const satisfies Record<ButtonSize, string>

export function buttonClass(variant: ButtonVariant = 'primary', size: ButtonSize = 'md', ...extra: ClassValue[]): string {
  return cn(BUTTON_BASE, BUTTON_VARIANTS[variant], BUTTON_SIZES[size], ...extra)
}

/** Text fields share one look: Input and Textarea. */
export const FIELD_CLASS =
  'w-full rounded-sm border border-border bg-surface px-3 text-sm text-foreground placeholder:text-muted-foreground ' +
  'outline-none transition-[border-color,box-shadow] duration-150 ease-out ' +
  'focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/30 ' +
  'disabled:cursor-not-allowed disabled:opacity-50 ' +
  'aria-invalid:border-destructive aria-invalid:ring-destructive/30 data-[invalid]:border-destructive'
