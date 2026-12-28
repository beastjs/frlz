// Call `toast.*` from anywhere (event handlers, hooks, plain modules). The <Toaster> in
// src/components/ui/Toast.btsx listens here and hands each toast to Base UI's manager.
// This module stays free of Base UI imports: plain .ts files that import its .tsrx
// sources break `tsrx-tsc`.
import { errorCodeOf, errorMessage } from './errors'

export type ToastType = 'success' | 'error' | 'info'

/** An in-app link on a toast. */
export interface ToastLink {
  label: string
  href: string
}

export interface ToastOptions {
  id: string
  type: ToastType
  title: string
  description?: string
  data?: { link: ToastLink }
}

export type ToastEvent = { action: 'add'; toast: ToastOptions } | { action: 'close'; id?: string }

type Listener = (event: ToastEvent) => void

let listener: Listener | null = null
// Toasts raised before the Toaster mounts are shown once it does.
let pending: ToastEvent[] = []
let nextId = 0

/** The Toaster's hook into this module. Returns the unsubscribe function. */
export function onToastEvent(next: Listener): () => void {
  listener = next
  const queued = pending
  pending = []
  for (const event of queued) next(event)
  return () => {
    if (listener === next) listener = null
  }
}

function emit(event: ToastEvent): void {
  if (listener) listener(event)
  else pending.push(event)
}

function show(type: ToastType, title: string, description?: string, link?: ToastLink): string {
  const id = `toast-${++nextId}`
  emit({ action: 'add', toast: { id, type, title, description, ...(link === undefined ? {} : { data: { link } }) } })
  return id
}

export const toast = {
  success: (title: string, description?: string, link?: ToastLink) => show('success', title, description, link),
  info: (title: string, description?: string) => show('info', title, description),
  /** Shows the friendly message for a thrown ConvexError (or a bare error code). */
  error: (error: unknown) => show('error', errorMessage(errorCodeOf(error))),
  /** An error toast with your own copy (for errors that carry no Convex code). */
  failure: (title: string, description?: string) => show('error', title, description),
  dismiss: (id?: string) => emit({ action: 'close', id }),
}
