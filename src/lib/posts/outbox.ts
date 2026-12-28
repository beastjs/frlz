// Posts on their way: written, with Post already pressed, while their files still upload.
// The outbox lives outside the component tree, so a post goes out by itself wherever the
// person is in the app. postQueue.ts connects it to Convex, the session and the toasts.
import { createStore, type StoreApi } from 'zustand/vanilla'
import type { Id } from '../../../convex/_generated/dataModel'
import type { PostType, PostVisibility } from '../../../convex/lib/validators'
import type { SessionStatus } from '../auth/guard'
import { errorCodeOf } from '../errors'
import { draftNeedsReset, postErrorMessage } from './composer'
import type { MediaUpload } from './mediaUpload'

export interface CreatePostArgs {
  type: PostType
  visibility: PostVisibility
  text?: string
  mediaIds: Id<'media_assets'>[]
}

export interface OutboxDraft {
  /** The account that wrote it: it is only ever posted as them. */
  ownerId: string
  type: PostType
  /** Trimmed. */
  text: string
  visibility: PostVisibility
  /** In display order. The outbox owns them from here. */
  uploads: MediaUpload[]
}

export interface OutboxItem extends OutboxDraft {
  key: string
  status: 'uploading' | 'posting' | 'failed'
  /** 0 to 1, by bytes. */
  progress: number
  error: string | null
}

export interface OutboxDeps {
  /** `posts.create`. */
  create(args: CreatePostArgs): Promise<Id<'posts'>>
  session(): { status: SessionStatus; userId: string | null }
  onPosted(postId: Id<'posts'>, type: PostType): void
}

export interface Outbox {
  store: StoreApi<{ items: OutboxItem[] }>
  add(draft: OutboxDraft): void
  /** Sends what failed again: the files that didn't upload, or the post itself. */
  retry(key: string): void
  /** Throws the post away. Does nothing once it is being posted. */
  discard(key: string): void
  /** Call when the session changes: a post never outlives its author's session. */
  sessionChanged(): void
}

/** The server refused what the post carries, so posting the same files again can't work. */
const REFUSED_CODES: readonly (string | undefined)[] = ['VALIDATION', 'NOT_FOUND']

export function createOutbox(deps: OutboxDeps): Outbox {
  const store = createStore<{ items: OutboxItem[] }>()(() => ({ items: [] }))
  /** Posts whose files the server refused: Retry uploads them all again. */
  const refused = new Set<string>()

  const find = (key: string) => store.getState().items.find((item) => item.key === key)
  const update = (key: string, change: Partial<OutboxItem>) =>
    store.setState(({ items }) => ({ items: items.map((item) => (item.key === key ? { ...item, ...change } : item)) }))
  const remove = (key: string) => {
    refused.delete(key)
    store.setState(({ items }) => ({ items: items.filter((item) => item.key !== key) }))
  }

  const post = async (item: OutboxItem, mediaIds: Id<'media_assets'>[]) => {
    const { key, type, visibility, text, uploads } = item
    update(key, { status: 'posting', progress: 1, error: null })
    try {
      const postId = await deps.create({ type, visibility, ...(text === '' ? {} : { text }), mediaIds })
      for (const upload of uploads) upload.release()
      // Signed out meanwhile: it is posted, but whoever is here now isn't told.
      if (find(key) === undefined) return
      remove(key)
      deps.onPosted(postId, type)
    } catch (error) {
      if (find(key) === undefined) return
      if (REFUSED_CODES.includes(errorCodeOf(error))) refused.add(key)
      update(key, { status: 'failed', error: postErrorMessage(error) })
    }
  }

  /** Follows the uploads: their progress, a failure, or the post once all are ready. */
  const refresh = (key: string) => {
    const item = find(key)
    if (item === undefined || item.status === 'posting') return
    const states = item.uploads.map((upload) => upload.getState())
    const failed = states.find((state) => state.status === 'error')
    if (failed !== undefined) {
      update(key, { status: 'failed', error: failed.error })
      return
    }
    const bytes = item.uploads.reduce((sum, upload) => sum + upload.size, 0)
    const sent = item.uploads.reduce((sum, upload, index) => sum + upload.size * states[index]!.progress, 0)
    update(key, { status: 'uploading', error: null, progress: bytes === 0 ? 0 : sent / bytes })
    const mediaIds = states.flatMap((state) => (state.status === 'ready' && state.assetId !== null ? [state.assetId] : []))
    // While the session loads, who is signed in isn't known: sessionChanged comes back here.
    if (mediaIds.length === states.length && deps.session().userId === item.ownerId) void post(item, mediaIds)
  }

  const discard = (item: OutboxItem, tellServer: boolean) => {
    for (const upload of item.uploads) upload.stop({ tellServer })
    remove(item.key)
  }

  return {
    store,
    add(draft) {
      const key = crypto.randomUUID()
      store.setState(({ items }) => ({ items: [...items, { ...draft, key, status: 'uploading', progress: 0, error: null }] }))
      for (const upload of draft.uploads) upload.subscribe(() => refresh(key))
      refresh(key)
    },
    retry(key) {
      const item = find(key)
      if (item?.status !== 'failed') return
      const resendAll = refused.delete(key)
      for (const upload of item.uploads) {
        if (resendAll || upload.getState().status === 'error') upload.restart()
      }
      refresh(key)
    },
    discard(key) {
      const item = find(key)
      if (item !== undefined && item.status !== 'posting') discard(item, true)
    },
    sessionChanged() {
      const { status, userId } = deps.session()
      for (const item of store.getState().items) {
        if (draftNeedsReset(item.ownerId, userId, status)) discard(item, false)
        else if (item.status === 'uploading') refresh(item.key)
      }
    },
  }
}

/** What a post on its way is called on the status card. */
export function outboxLabel(item: Pick<OutboxItem, 'status' | 'type' | 'uploads'>): string {
  const count = item.uploads.length
  const what = item.type === 'video' ? 'video' : count === 1 ? 'image' : `${count} images`
  if (item.status === 'failed') return `Your ${what} didn't post`
  return count === 1 ? `Posting your ${what}…` : `Posting ${what}…`
}
