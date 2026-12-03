export interface ComponentLoader<Component> {
  load(): Promise<Component>
  loaded(): Component | undefined
  preload(): void
  retry(): void
}

/** Share one import between intent prefetching and rendering. Keep successful modules for this tab. */
export function componentLoader<Component>(importModule: () => Promise<{ default: Component }>): ComponentLoader<Component> {
  let promise: Promise<Component> | undefined
  let component: Component | undefined
  let failed = false

  const load = () => promise ??= importModule().then(
    (module) => component = module.default,
    (error: unknown) => {
      failed = true
      throw error
    },
  )

  const retry = () => {
    if (!failed) return
    failed = false
    promise = undefined
  }

  return {
    load,
    loaded: () => component,
    preload: () => { void load().catch(retry) },
    retry,
  }
}
