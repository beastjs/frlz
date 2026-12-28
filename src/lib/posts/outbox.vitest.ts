import { ConvexError } from 'convex/values'
import { describe, expect, test } from 'vitest'
import type { Id } from '../../../convex/_generated/dataModel'
import type { SessionStatus } from '../auth/guard'
import { ERROR_MESSAGES } from '../errors'
import { PutFailedError } from '../media/imageUpload'
import { startMediaUpload, type MediaUpload } from './mediaUpload'
import { createOutbox, outboxLabel, type CreatePostArgs, type OutboxDraft } from './outbox'

const asset = (n: number) => `asset-${n}` as Id<'media_assets'>
const POST = 'post-1' as Id<'posts'>
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

/** Real uploads over a fake network, and an outbox over a fake server. */
function setup() {
  const sent: { onProgress(fraction: number): void; signal: AbortSignal; resolve(id: Id<'media_assets'>): void; reject(error: unknown): void }[] = []
  const cancelled: string[] = []
  const released: string[] = []
  const attempt = (onProgress: (fraction: number) => void, signal: AbortSignal) =>
    new Promise<Id<'media_assets'>>((resolve, reject) => sent.push({ onProgress, signal, resolve, reject }))
  let previews = 0
  const pick = (kind: 'image' | 'video' = 'image', size = 1): MediaUpload =>
    startMediaUpload(new File(['x'.repeat(size)], 'file'), kind, {
      image: (_file, onProgress, signal) => attempt(onProgress, signal),
      video: (_file, hooks) => {
        hooks.onStarted!(asset(100 + sent.length))
        return attempt(hooks.onProgress!, hooks.signal!)
      },
      cancelVideo: async (id) => cancelled.push(id),
      createPreview: () => `blob:${++previews}`,
      releasePreview: (url) => released.push(url),
    })
  const session: { status: SessionStatus; userId: string | null } = { status: 'ready', userId: 'ana' }
  const created: CreatePostArgs[] = []
  const posted: [string, string][] = []
  const server = { answer: (): Promise<Id<'posts'>> => Promise.resolve(POST) }
  const outbox = createOutbox({
    create: (args) => {
      created.push(args)
      return server.answer()
    },
    session: () => session,
    onPosted: (postId, type) => posted.push([postId, type]),
  })
  const draft = (uploads: MediaUpload[], change: Partial<OutboxDraft> = {}): OutboxDraft => ({
    ownerId: 'ana',
    type: uploads[0]!.kind === 'video' ? 'video' : uploads.length > 1 ? 'carousel' : 'image',
    text: 'Hello',
    visibility: 'followers',
    uploads,
    ...change,
  })
  const items = () => outbox.store.getState().items
  return { outbox, pick, draft, items, sent, session, created, posted, server, cancelled, released }
}

describe('outbox', () => {
  test('posts once, by itself, when the last upload finishes, with the media in order', async () => {
    const { outbox, pick, draft, items, sent, created, posted, released } = setup()
    outbox.add(draft([pick(), pick()]))
    sent[1]!.resolve(asset(2))
    await settle()
    expect(created).toEqual([])
    expect(items()).toMatchObject([{ status: 'uploading' }])
    sent[0]!.resolve(asset(1))
    await settle()
    expect(created).toEqual([{ type: 'carousel', visibility: 'followers', text: 'Hello', mediaIds: [asset(1), asset(2)] }])
    expect(posted).toEqual([[POST, 'carousel']])
    expect(items()).toEqual([])
    expect(released).toEqual(['blob:1', 'blob:2'])
  })

  test('an upload that finished just before the handover still posts, without a caption when there is none', async () => {
    const { outbox, pick, draft, sent, created, cancelled } = setup()
    const video = pick('video')
    sent[0]!.resolve(asset(1))
    await settle()
    outbox.add(draft([video], { text: '' }))
    await settle()
    expect(created).toEqual([{ type: 'video', visibility: 'followers', mediaIds: [asset(1)] }])
    expect(cancelled).toEqual([])
  })

  test('progress counts bytes, not files', () => {
    const { outbox, pick, draft, items, sent } = setup()
    outbox.add(draft([pick('image', 30), pick('image', 10)]))
    sent[0]!.onProgress(0.5)
    sent[1]!.onProgress(1)
    expect(items()[0]!.progress).toBeCloseTo(25 / 40)
  })

  test('a failed upload keeps the post; Retry sends only that file and keeps the order', async () => {
    const { outbox, pick, draft, items, sent, created } = setup()
    outbox.add(draft([pick(), pick()]))
    sent[0]!.reject(new PutFailedError(0))
    sent[1]!.resolve(asset(2))
    await settle()
    expect(items()).toMatchObject([{ status: 'failed', error: "The upload didn't go through. Check your connection and try again." }])
    outbox.retry(items()[0]!.key)
    expect(items()).toMatchObject([{ status: 'uploading', error: null }])
    expect(sent).toHaveLength(3)
    sent[2]!.resolve(asset(3))
    await settle()
    expect(created).toMatchObject([{ mediaIds: [asset(3), asset(2)] }])
  })

  test('the server turns the post down: Retry posts again without sending the files again', async () => {
    const { outbox, pick, draft, items, sent, created, posted, server } = setup()
    server.answer = () => Promise.reject(new ConvexError({ code: 'RATE_LIMITED' }))
    outbox.add(draft([pick()]))
    sent[0]!.resolve(asset(1))
    await settle()
    expect(items()).toMatchObject([{ status: 'failed', error: ERROR_MESSAGES.RATE_LIMITED }])
    expect(posted).toEqual([])
    server.answer = () => Promise.resolve(POST)
    outbox.retry(items()[0]!.key)
    outbox.retry(items()[0]!.key)
    await settle()
    expect(sent).toHaveLength(1)
    expect(created).toHaveLength(2)
    expect(posted).toHaveLength(1)
  })

  test('the server refuses the file (Mux rejected the video): Retry sends it again', async () => {
    const { outbox, pick, draft, items, sent, created, server } = setup()
    server.answer = () => Promise.reject(new ConvexError({ code: 'VALIDATION', message: "That video didn't upload. Try again." }))
    outbox.add(draft([pick('video')]))
    sent[0]!.resolve(asset(1))
    await settle()
    expect(items()).toMatchObject([{ status: 'failed', error: "That video didn't upload. Try again." }])
    server.answer = () => Promise.resolve(POST)
    outbox.retry(items()[0]!.key)
    expect(sent).toHaveLength(2)
    sent[1]!.resolve(asset(2))
    await settle()
    expect(created.at(-1)).toMatchObject({ mediaIds: [asset(2)] })
    expect(items()).toEqual([])
  })

  test('discard stops the upload and never posts it', async () => {
    const { outbox, pick, draft, items, sent, created, cancelled } = setup()
    outbox.add(draft([pick('video')]))
    outbox.discard(items()[0]!.key)
    expect(sent[0]!.signal.aborted).toBe(true)
    expect(cancelled).toHaveLength(1)
    sent[0]!.resolve(asset(1))
    await settle()
    expect(items()).toEqual([])
    expect(created).toEqual([])
  })

  test('once the post is being made it is too late to discard it', async () => {
    const { outbox, pick, draft, items, sent, posted, server, cancelled } = setup()
    let answer = (_id: Id<'posts'>) => {}
    server.answer = () => new Promise((resolve) => { answer = resolve })
    outbox.add(draft([pick('video')]))
    sent[0]!.resolve(asset(1))
    await settle()
    expect(items()).toMatchObject([{ status: 'posting' }])
    outbox.discard(items()[0]!.key)
    answer(POST)
    await settle()
    expect(cancelled).toEqual([])
    expect(posted).toHaveLength(1)
  })

  test('signing out while the post is being made: it leaves the screen and nobody is told', async () => {
    const { outbox, pick, draft, items, sent, session, posted, server } = setup()
    let answer = (_id: Id<'posts'>) => {}
    server.answer = () => new Promise((resolve) => { answer = resolve })
    outbox.add(draft([pick()]))
    sent[0]!.resolve(asset(1))
    await settle()
    Object.assign(session, { status: 'signedOut', userId: null })
    outbox.sessionChanged()
    expect(items()).toEqual([])
    answer(POST)
    await settle()
    expect(posted).toEqual([])
  })

  test('posts go out side by side, each on its own', async () => {
    const { outbox, pick, draft, items, sent, created } = setup()
    outbox.add(draft([pick('video')], { text: 'Slow' }))
    outbox.add(draft([pick()], { text: 'Quick' }))
    sent[1]!.resolve(asset(2))
    await settle()
    expect(created).toMatchObject([{ text: 'Quick' }])
    expect(items()).toMatchObject([{ text: 'Slow', status: 'uploading' }])
  })

  test("signing out, or another account, throws the posts away without telling the server", async () => {
    for (const next of [{ status: 'signedOut', userId: null }, { status: 'ready', userId: 'ben' }] as const) {
      const { outbox, pick, draft, items, sent, session, created, cancelled } = setup()
      outbox.add(draft([pick('video')]))
      Object.assign(session, next)
      outbox.sessionChanged()
      expect(items()).toEqual([])
      expect(sent[0]!.signal.aborted).toBe(true)
      sent[0]!.resolve(asset(1))
      await settle()
      expect(created).toEqual([])
      expect(cancelled).toEqual([])
    }
  })

  test('uploads that finish while the session loads wait until the author is back', async () => {
    const { outbox, pick, draft, items, sent, session, created } = setup()
    outbox.add(draft([pick()]))
    Object.assign(session, { status: 'loading', userId: null })
    outbox.sessionChanged()
    sent[0]!.resolve(asset(1))
    await settle()
    expect(created).toEqual([])
    expect(items()).toHaveLength(1)
    Object.assign(session, { status: 'ready', userId: 'ana' })
    outbox.sessionChanged()
    await settle()
    expect(created).toHaveLength(1)
  })
})

describe('outboxLabel', () => {
  test('names what is on its way, and what did not make it', () => {
    const { outbox, pick, draft, items } = setup()
    outbox.add(draft([pick('video')]))
    outbox.add(draft([pick()]))
    outbox.add(draft([pick(), pick(), pick()]))
    expect(items().map(outboxLabel)).toEqual(['Posting your video…', 'Posting your image…', 'Posting 3 images…'])
    expect(items().map((item) => outboxLabel({ ...item, status: 'failed' }))).toEqual([
      "Your video didn't post",
      "Your image didn't post",
      "Your 3 images didn't post",
    ])
  })
})
