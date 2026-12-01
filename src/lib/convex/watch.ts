// One live query as an external store for `useSyncExternalStore` (see hooks.ts).
// Listeners share one backend subscription, started by the first and stopped by the last.

export interface WatchSnapshot<T> {
  /** Undefined until the first result. */
  value: T | undefined
  error: Error | null
}

/** Starts the backend subscription; returns its stop function. */
export type StartWatch<T> = (onResult: (value: T) => void, onError: (error: Error) => void) => () => void

export class QueryWatch<T> {
  private listeners = new Set<() => void>()
  private stop: (() => void) | null = null
  private snapshot: WatchSnapshot<T>

  constructor(
    private readonly start: StartWatch<T>,
    /** A value the client already holds for this query, shown before the subscription answers. */
    initial?: T,
  ) {
    this.snapshot = { value: initial, error: null }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    if (this.stop === null) {
      this.stop = this.start(
        (value) => this.publish({ value, error: null }),
        (error) => this.publish({ value: this.snapshot.value, error }),
      )
    }
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0 && this.stop !== null) {
        this.stop()
        this.stop = null
      }
    }
  }

  getSnapshot = (): WatchSnapshot<T> => this.snapshot

  private publish(next: WatchSnapshot<T>): void {
    this.snapshot = next
    for (const listener of [...this.listeners]) listener()
  }
}
