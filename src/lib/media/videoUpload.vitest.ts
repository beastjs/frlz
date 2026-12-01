import { describe, expect, test } from 'vitest'
import { ConvexError } from 'convex/values'
import type { Id } from '../../../convex/_generated/dataModel'
import { VIDEO_MAX_BYTES } from '../../../convex/media/rules'
import { uploadVideo, videoFileProblem, videoUploadErrorMessage, VideoUploadCancelled, type ChunkedUpload } from './videoUpload'

const ASSET = 'asset-1' as Id<'media_assets'>

/** A fake @mux/upchunk upload that the test drives. */
function fakeChunks() {
  const handlers = new Map<string, ((event: CustomEvent) => void)[]>()
  const state = { aborted: false, options: null as null | { endpoint: string; file: File } }
  const upload: ChunkedUpload = {
    on(name, fn) {
      handlers.set(name, [...(handlers.get(name) ?? []), fn])
    },
    abort() {
      state.aborted = true
    },
  }
  const emit = (name: string, detail?: unknown) => {
    for (const fn of handlers.get(name) ?? []) fn(new CustomEvent(name, { detail }))
  }
  const createUpload = (options: { endpoint: string; file: File }) => {
    state.options = options
    return upload
  }
  return { createUpload, emit, state }
}

const file = (type = 'video/mp4', size = 1000) => {
  const blob = new File(['x'], 'clip.mp4', { type })
  Object.defineProperty(blob, 'size', { value: size })
  return blob
}

describe('videoFileProblem', () => {
  test('takes video/* up to 2 GB, like the server', () => {
    expect(videoFileProblem({ type: 'video/mp4', size: 10 })).toBeNull()
    expect(videoFileProblem({ type: 'video/quicktime', size: VIDEO_MAX_BYTES })).toBeNull()
    expect(videoFileProblem({ type: 'video/mp4', size: VIDEO_MAX_BYTES + 1 })).toBe('Choose a video up to 2 GB.')
    expect(videoFileProblem({ type: 'image/png', size: 10 })).toBe('Choose a video file.')
    expect(videoFileProblem({ type: '', size: 10 })).toBe('Choose a video file.')
    expect(videoFileProblem({ type: 'video/mp4', size: 0 })).toBe('That file is empty.')
  })
})

describe('uploadVideo', () => {
  test('asks for an upload for this origin, sends the file in chunks, and reports progress as a fraction', async () => {
    const chunks = fakeChunks()
    const calls: unknown[] = []
    const progress: number[] = []
    const done = uploadVideo(
      file(),
      {
        origin: 'http://localhost:3000',
        createUpload: async (args) => {
          calls.push(args)
          return { assetId: ASSET, uploadUrl: 'https://upload.example/1' }
        },
        loadChunks: async () => chunks.createUpload,
      },
      {
        onStarted: (assetId) => calls.push({ started: assetId }),
        onProgress: (fraction) => progress.push(fraction),
      },
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(calls).toEqual([{ contentType: 'video/mp4', size: 1000, origin: 'http://localhost:3000' }, { started: ASSET }])
    expect(chunks.state.options?.endpoint).toBe('https://upload.example/1')
    chunks.emit('progress', 42.5)
    chunks.emit('progress', 140)
    chunks.emit('success')
    await expect(done).resolves.toBe(ASSET)
    expect(progress).toEqual([0.425, 1, 1])
  })

  test('a bad file is refused before anything is sent', async () => {
    let asked = false
    const result = uploadVideo(file('image/png'), {
      origin: 'http://localhost:3000',
      createUpload: async () => {
        asked = true
        return { assetId: ASSET, uploadUrl: 'x' }
      },
      loadChunks: async () => fakeChunks().createUpload,
    })
    await expect(result).rejects.toThrow('Choose a video file.')
    expect(asked).toBe(false)
  })

  test('an upchunk error rejects with its message', async () => {
    const chunks = fakeChunks()
    const done = uploadVideo(file(), {
      origin: 'o',
      createUpload: async () => ({ assetId: ASSET, uploadUrl: 'u' }),
      loadChunks: async () => chunks.createUpload,
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    chunks.emit('error', { message: 'Server responded with 403', chunkNumber: 2, attempts: 5 })
    await expect(done).rejects.toThrow('403')
    expect(videoUploadErrorMessage(await done.catch((e: unknown) => e))).toBe("The upload didn't go through. Check your connection and try again.")
  })

  test('aborting stops upchunk and rejects as cancelled, before or after the upload starts', async () => {
    const chunks = fakeChunks()
    const controller = new AbortController()
    const done = uploadVideo(
      file(),
      { origin: 'o', createUpload: async () => ({ assetId: ASSET, uploadUrl: 'u' }), loadChunks: async () => chunks.createUpload },
      { signal: controller.signal },
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    controller.abort()
    await expect(done).rejects.toBeInstanceOf(VideoUploadCancelled)
    expect(chunks.state.aborted).toBe(true)

    const early = new AbortController()
    early.abort()
    const never = uploadVideo(
      file(),
      { origin: 'o', createUpload: async () => ({ assetId: ASSET, uploadUrl: 'u' }), loadChunks: async () => fakeChunks().createUpload },
      { signal: early.signal },
    )
    await expect(never).rejects.toBeInstanceOf(VideoUploadCancelled)
  })
})

describe('cancelled while the upload is being made', () => {
  test('onStarted still names the asset (so it can be cancelled on the server), and nothing is sent', async () => {
    const chunks = fakeChunks()
    const controller = new AbortController()
    let finishCreate: (value: { assetId: Id<'media_assets'>; uploadUrl: string }) => void = () => {}
    const started: Id<'media_assets'>[] = []
    const done = uploadVideo(
      file(),
      { origin: 'o', createUpload: () => new Promise((resolve) => (finishCreate = resolve)), loadChunks: async () => chunks.createUpload },
      { signal: controller.signal, onStarted: (assetId) => started.push(assetId) },
    )
    controller.abort()
    finishCreate({ assetId: ASSET, uploadUrl: 'u' })
    await expect(done).rejects.toBeInstanceOf(VideoUploadCancelled)
    expect(started).toEqual([ASSET])
    expect(chunks.state.options).toBeNull()
  })
})

describe('videoUploadErrorMessage', () => {
  test("uses the server's words for VALIDATION, and a fallback otherwise", () => {
    expect(videoUploadErrorMessage(new ConvexError({ code: 'VALIDATION', message: "Video uploads aren't allowed from this site." }))).toBe(
      "Video uploads aren't allowed from this site.",
    )
    expect(videoUploadErrorMessage(new Error('boom'))).toBe("Couldn't upload that video. Try again.")
  })
})
