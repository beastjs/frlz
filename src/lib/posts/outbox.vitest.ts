import { ConvexError } from 'convex/values'
import { describe, expect, test } from 'vitest'
import type { Id } from '../../../convex/_generated/dataModel'
import { createSession, type MeResult, type SessionState } from '../../stores/sessionCore'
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
  const session: { uid: string | null; userId: string | null } = { uid: 'uid-ana', userId: 'ana' }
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
    ownerUid: 'uid-ana',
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
    Object.assign(session, { uid: null, userId: null })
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
    for (const next of [{ uid: null, userId: null }, { uid: 'uid-ben', userId: 'ben' }] as const) {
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
    Object.assign(session, { userId: null })
    outbox.sessionChanged()
    sent[0]!.resolve(asset(1))
    await settle()
    expect(created).toEqual([])
    expect(items()).toHaveLength(1)
    Object.assign(session, { userId: 'ana' })
    outbox.sessionChanged()
    await settle()
    expect(created).toHaveLength(1)
  })

  test('switching accounts throws the posts away before the next account is connected, however its sign-in ends', async () => {
    const { outbox, pick, draft, items, sent, session, created, cancelled, released } = setup()
    // The session as the app runs it, over a fake Firebase and Convex.
    let uid = 'uid-ana'
    let authChanged = () => {}
    let answerMe = (_me: MeResult) => {}
    let failMe = (_error: Error) => {}
    const atConnect: number[] = []
    const app = createSession({
      subscribeToAuthState: (listener) => {
        authChanged = listener
        return () => {}
      },
      currentUid: () => uid,
      connect: () => atConnect.push(outbox.store.getState().items.length),
      disconnect: () => {},
      ensureCurrent: async () => null,
      watchMe: (onResult, onError) => {
        answerMe = onResult
        failMe = onError
        return () => {}
      },
      signOut: async () => {},
      onError: () => {},
      log: () => {},
    })
    const states: SessionState['status'][] = []
    app.store.subscribe(({ status, uid: owner, me }) => {
      states.push(status)
      Object.assign(session, { uid: owner, userId: me?.user._id ?? null })
      outbox.sessionChanged()
    })
    app.start()
    authChanged()
    await settle()
    answerMe({ user: { _id: 'ana' }, profile: {} } as unknown as MeResult)
    outbox.add(draft([pick()]))
    outbox.add(draft([pick('video')]))
    sent[0]!.reject(new PutFailedError(0))
    await settle()
    const [failed] = items()
    expect(items()).toMatchObject([{ status: 'failed' }, { status: 'uploading' }])

    uid = 'uid-ben'
    authChanged()
    expect(states.at(-1)).toBe('loading')
    expect(atConnect).toEqual([0, 0])
    expect(items()).toEqual([])
    expect(released).toEqual(['blob:1', 'blob:2'])
    expect(sent[1]!.signal.aborted).toBe(true)
    await settle()
    failMe(new Error('offline'))
    expect(states.at(-1)).toBe('error')
    outbox.retry(failed!.key)
    await settle()
    expect(sent).toHaveLength(2)
    expect(created).toEqual([])
    expect(cancelled).toEqual([])
  })

  test("Retry never sends another account's files, even before the queue hears of the switch", async () => {
    const { outbox, pick, draft, items, sent, session } = setup()
    outbox.add(draft([pick()]))
    sent[0]!.reject(new PutFailedError(0))
    await settle()
    Object.assign(session, { uid: 'uid-ben', userId: null })
    outbox.retry(items()[0]!.key)
    expect(sent).toHaveLength(1)
  })

  test('the same account loading again keeps its posts, failed ones too', async () => {
    const { outbox, pick, draft, items, sent, session } = setup()
    outbox.add(draft([pick()]))
    sent[0]!.reject(new PutFailedError(0))
    await settle()
    Object.assign(session, { userId: null })
    outbox.sessionChanged()
    expect(items()).toMatchObject([{ status: 'failed' }])
  })

  test('while they are asked whether to discard it, a post waits; confirming never posts it', async () => {
    const { outbox, pick, draft, items, sent, created, released } = setup()
    outbox.add(draft([pick(), pick()]))
    const { key } = items()[0]!
    sent[0]!.resolve(asset(1))
    await settle()
    expect(outbox.hold(key)).toBe(true)
    sent[1]!.resolve(asset(2))
    await settle()
    // Nor does anything else that would let it go.
    outbox.sessionChanged()
    await settle()
    expect(created).toEqual([])
    expect(items()).toMatchObject([{ status: 'uploading', progress: 1 }])
    outbox.discard(key)
    await settle()
    expect(created).toEqual([])
    expect(items()).toEqual([])
    expect(released).toEqual(['blob:1', 'blob:2'])
  })

  test('keeping it after all posts it, once, as soon as its files are ready', async () => {
    const { outbox, pick, draft, items, sent, created } = setup()
    outbox.add(draft([pick()], { text: 'Ready' }))
    outbox.add(draft([pick()], { text: 'Not yet' }))
    const [ready, waiting] = items()
    outbox.hold(ready!.key)
    outbox.hold(waiting!.key)
    sent[0]!.resolve(asset(1))
    await settle()
    outbox.resume(ready!.key)
    outbox.resume(waiting!.key)
    await settle()
    expect(created).toMatchObject([{ text: 'Ready' }])
    sent[1]!.resolve(asset(2))
    await settle()
    expect(created).toMatchObject([{ text: 'Ready' }, { text: 'Not yet' }])
  })

  test('a post that did not go out only waits for Retry, whatever they answer', async () => {
    const { outbox, pick, draft, items, sent, created, server } = setup()
    server.answer = () => Promise.reject(new ConvexError({ code: 'RATE_LIMITED' }))
    outbox.add(draft([pick()]))
    sent[0]!.resolve(asset(1))
    await settle()
    const { key } = items()[0]!
    expect(outbox.hold(key)).toBe(true)
    outbox.resume(key)
    await settle()
    expect(created).toHaveLength(1)
    expect(items()).toMatchObject([{ status: 'failed' }])
  })

  test('there is nothing to ask once it is being posted, or gone', async () => {
    const { outbox, pick, draft, items, sent, server } = setup()
    server.answer = () => new Promise(() => {})
    outbox.add(draft([pick()]))
    const { key } = items()[0]!
    sent[0]!.resolve(asset(1))
    await settle()
    expect(outbox.hold(key)).toBe(false)
    expect(outbox.hold('gone')).toBe(false)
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
