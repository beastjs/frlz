// The only way components read and write Convex data. Built on the plain ConvexClient
// (convex/browser) and Octane's useSyncExternalStore; there is no React provider.
import {
  getFunctionName,
  type FunctionArgs,
  type FunctionReference,
  type FunctionReturnType,
  type PaginationOptions,
  type PaginationResult,
} from 'convex/server'
import { convexToJson, type Value } from 'convex/values'
import { useCallback, useMemo, useSyncExternalStore } from 'octane'
import { useViewer, viewerStore } from '@/stores/session'
import type { Viewer } from '@/stores/viewer'
import { convex } from './client'
import { PaginatedQueryStore, type PaginatedStatus } from './paginated'
import { QueryWatch } from './watch'

/** A query whose args include `paginationOpts` and which returns a page. */
export type PaginatedQueryReference = FunctionReference<
  'query',
  'public',
  { paginationOpts: PaginationOptions },
  PaginationResult<any>
>

export type PaginatedQueryArgs<Q extends PaginatedQueryReference> = Omit<FunctionArgs<Q>, 'paginationOpts'>
export type PaginatedQueryItem<Q extends PaginatedQueryReference> = FunctionReturnType<Q>['page'][number]

export interface UsePaginatedQueryResult<Item> {
  results: Item[]
  status: PaginatedStatus
  loadMore(numItems: number): void
}

/** Identity of a query + args: the same key means the same subscription. */
function queryKey(query: FunctionReference<'query', any>, args: Record<string, Value>): string {
  return `${getFunctionName(query)}:${JSON.stringify(convexToJson(args))}`
}

// Unique within this client. Convex can replay a previous subscriber's answer
// through onUpdate itself, even if we never call localQueryResult.
let nextRequestId = 0

// The session can change before Octane has disposed the old subscription.
function watchViewer<Q extends FunctionReference<'query'>>(
  viewer: Viewer,
  query: Q,
  args: FunctionArgs<Q>,
  onResult: (value: FunctionReturnType<Q>) => void,
  onError: (error: Error) => void,
) {
  let active = true
  const stop = convex.onUpdate(query, args, (value) => {
    if (active && viewerStore.getState() === viewer) onResult(value)
  }, (error) => {
    if (active && viewerStore.getState() === viewer) onError(error)
  })
  return () => {
    if (!active) return
    active = false
    stop()
  }
}

const SKIPPED = new QueryWatch<never>(() => () => {})

/**
 * The result the client already holds for this query (another component subscribes to
 * it), so a remount shows data at once. A cached error is left for the subscription to report.
 */
function cachedResult<Q extends FunctionReference<'query'>>(query: Q, args: FunctionArgs<Q>): FunctionReturnType<Q> | undefined {
  try {
    return convex.client.localQueryResult(getFunctionName(query), args) as FunctionReturnType<Q> | undefined
  } catch {
    return undefined
  }
}

/**
 * Live result of a query: undefined while loading, then every update. Pass `'skip'` to
 * not subscribe. A query error is thrown during render (catch it with a BTSX `try` block).
 */
export function useQuery<Q extends FunctionReference<'query'>>(
  query: Q,
  args: FunctionArgs<Q> | 'skip',
): FunctionReturnType<Q> | undefined {
  const { value, error } = useQueryState(query, args)
  if (error !== null) throw error
  return value
}

/**
 * `useQuery` for a page that handles a failure itself: the error is returned, not
 * thrown (`value` keeps the last good result). For checks that are optional, such as
 * a live username availability hint. Another `attempt` asks the server again.
 */
export function useQueryState<Q extends FunctionReference<'query'>>(
  query: Q,
  args: FunctionArgs<Q> | 'skip',
  attempt = 0,
): { value: FunctionReturnType<Q> | undefined; error: Error | null } {
  const key = args === 'skip' ? 'skip' : queryKey(query, args)
  const watch = useMemo((): QueryWatch<FunctionReturnType<Q>> => {
    if (args === 'skip') return SKIPPED
    return new QueryWatch<FunctionReturnType<Q>>(
      (onResult, onError) => convex.onUpdate(query, args, onResult, onError),
      cachedResult(query, args),
    )
    // `key` captures query + args by value; new object literals each render do not resubscribe.
  }, [key, attempt])
  return useSyncExternalStore(watch.subscribe, watch.getSnapshot)
}

/** For access checks whose validators accept a client-only requestId. A remount,
 * a new viewer and each retry all need a new server answer, including offline. */
export function useFreshQueryState<Q extends FunctionReference<'query', 'public', { requestId?: number }>>(
  query: Q,
  args: FunctionArgs<Q> | 'skip',
  attempt = 0,
): { value: FunctionReturnType<Q> | undefined; error: Error | null } {
  const viewer = useViewer()
  const key = args === 'skip' ? 'skip' : queryKey(query, args)
  const watch = useMemo((): QueryWatch<FunctionReturnType<Q>> => {
    if (viewer === null || args === 'skip') return SKIPPED
    return new QueryWatch<FunctionReturnType<Q>>((onResult, onError) => {
      const request = { ...args, requestId: ++nextRequestId }
      return watchViewer(viewer, query, request, onResult, onError)
    })
  }, [viewer, key, attempt])
  const snapshot = useSyncExternalStore(watch.subscribe, watch.getSnapshot)
  return snapshot.error === null ? snapshot : { value: undefined, error: snapshot.error }
}

const SKIPPED_PAGES = new PaginatedQueryStore<never>(() => () => {}, 0)

/**
 * A live, growing list. Starts with `initialNumItems`; `loadMore(n)` adds a page of `n`.
 * Every loaded page stays live (its own subscription, keyed by cursor, pinned at its end
 * cursor once a later page exists) and results concatenate in order. Status: `loading`
 * (first page) → `canLoadMore` ⇄ `loadingMore` → `exhausted`. Pass `'skip'` to not
 * subscribe. `initialPages` starts with that many pages, for a list returned to. A failing page's error is thrown during render until that page answers again.
 */
export function usePaginatedQuery<Q extends PaginatedQueryReference>(
  query: Q,
  args: PaginatedQueryArgs<Q> | 'skip',
  opts: { initialNumItems: number; initialPages?: number; fresh?: boolean },
): UsePaginatedQueryResult<PaginatedQueryItem<Q>> {
  const viewer = useViewer()
  const key = args === 'skip' ? 'skip' : `${queryKey(query, args as Record<string, Value>)}:${opts.initialNumItems}:${opts.initialPages ?? 1}`
  const store = useMemo((): PaginatedQueryStore<PaginatedQueryItem<Q>> => {
    if (viewer === null || args === 'skip') return SKIPPED_PAGES
    // Normal lists can share a subscription within one session. For a fresh
    // list reserve a distinct (negative) pagination id for every mount.
    const id = opts.fresh ? -(++nextRequestId) : viewer.generation
    return new PaginatedQueryStore<PaginatedQueryItem<Q>>(({ cursor, numItems, endCursor }, onResult, onError) => {
      const paginationOpts = endCursor === null ? { id, cursor, numItems } : { id, cursor, numItems, endCursor }
      const pageArgs = { ...args, paginationOpts } as FunctionArgs<Q>
      return watchViewer(viewer, query, pageArgs, onResult, onError)
    }, opts.initialNumItems, opts.initialPages)
  }, [key, viewer, opts.fresh])
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)
  if (snapshot.error !== null) throw snapshot.error
  return useMemo(
    () => ({ results: snapshot.results, status: snapshot.status, loadMore: store.loadMore }),
    [snapshot, store],
  )
}

/** A stable function that runs the mutation and resolves with its return value. */
export function useMutation<M extends FunctionReference<'mutation'>>(
  mutation: M,
): (args: FunctionArgs<M>) => Promise<FunctionReturnType<M>> {
  const name = getFunctionName(mutation)
  return useCallback((args: FunctionArgs<M>) => convex.mutation(mutation, args), [name])
}

/** A stable function that runs the action and resolves with its return value. */
export function useAction<A extends FunctionReference<'action'>>(
  action: A,
): (args: FunctionArgs<A>) => Promise<FunctionReturnType<A>> {
  const name = getFunctionName(action)
  return useCallback((args: FunctionArgs<A>) => convex.action(action, args), [name])
}
