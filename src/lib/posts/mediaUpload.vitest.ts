import { describe, expect, test } from 'vitest'
import type { Id } from '../../../convex/_generated/dataModel'
import { PutFailedError } from '../media/imageUpload'
import { VideoUploadFailed, type VideoUploadHooks } from '../media/videoUpload'
import { startMediaUpload, type MediaUploadDeps } from './mediaUpload'

const asset = (n: number) => `asset-${n}` as Id<'media_assets'>
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

/** Uploads the test drives: each attempt is recorded and settles when told to. */
function fakes() {
  const images: { onProgress(fraction: number): void; signal: AbortSignal; resolve(id: Id<'media_assets'>): void; reject(error: unknown): void }[] = []
  const videos: { hooks: VideoUploadHooks; resolve(id: Id<'media_assets'>): void; reject(error: unknown): void }[] = []
  const cancelled: string[] = []
  const released: string[] = []
  const deps: MediaUploadDeps = {
    image: (_file, onProgress, signal) => new Promise((resolve, reject) => images.push({ onProgress, signal, resolve, reject })),
    video: (_file, hooks) => new Promise((resolve, reject) => videos.push({ hooks, resolve, reject })),
    cancelVideo: async (assetId) => cancelled.push(assetId),
    createPreview: () => 'blob:preview',
    releasePreview: (url) => released.push(url),
  }
  return { deps, images, videos, cancelled, released }
}

const picture = new File(['picture'], 'a.png', { type: 'image/png' })
const clip = new File(['clip'], 'a.mp4', { type: 'video/mp4' })

describe('startMediaUpload', () => {
  test('starts at once, reports progress, then is ready with its asset', async () => {
    const { deps, images } = fakes()
    const upload = startMediaUpload(picture, 'image', deps)
    expect(upload).toMatchObject({ kind: 'image', size: picture.size, previewUrl: 'blob:preview' })
    let changes = 0
    upload.subscribe(() => changes++)
    images[0]!.onProgress(0.5)
    expect(upload.getState()).toEqual({ status: 'uploading', progress: 0.5, assetId: null, error: null })
    images[0]!.resolve(asset(1))
    await settle()
    expect(upload.getState()).toEqual({ status: 'ready', progress: 1, assetId: asset(1), error: null })
    expect(changes).toBe(2)
  })

  test('a failure says why, for each kind', async () => {
    const { deps, images, videos } = fakes()
    const image = startMediaUpload(picture, 'image', deps)
    const video = startMediaUpload(clip, 'video', deps)
    images[0]!.reject(new PutFailedError(0))
    videos[0]!.reject(new VideoUploadFailed('dropped'))
    await settle()
    for (const upload of [image, video]) {
      expect(upload.getState()).toMatchObject({ status: 'error', error: "The upload didn't go through. Check your connection and try again." })
    }
  })

  test('restart sends the file again, and news from the first attempt is ignored', async () => {
    const { deps, images } = fakes()
    const upload = startMediaUpload(picture, 'image', deps)
    images[0]!.onProgress(0.9)
    upload.restart()
    expect(images[0]!.signal.aborted).toBe(true)
    expect(upload.getState()).toEqual({ status: 'uploading', progress: 0, assetId: null, error: null })
    images[0]!.onProgress(1)
    images[0]!.reject(new Error('aborted'))
    await settle()
    expect(upload.getState()).toMatchObject({ status: 'uploading', progress: 0 })
    images[1]!.resolve(asset(2))
    await settle()
    expect(upload.getState()).toMatchObject({ status: 'ready', assetId: asset(2) })
  })

  test('restarting a video cancels the asset it replaces', async () => {
    const { deps, videos, cancelled } = fakes()
    const upload = startMediaUpload(clip, 'video', deps)
    videos[0]!.hooks.onStarted!(asset(1))
    videos[0]!.reject(new VideoUploadFailed('dropped'))
    await settle()
    upload.restart()
    expect(cancelled).toEqual([asset(1)])
    expect(videos).toHaveLength(2)
  })

  test('stop aborts, releases the preview, cancels the video on the server and says nothing more', async () => {
    const { deps, videos, cancelled, released } = fakes()
    const upload = startMediaUpload(clip, 'video', deps)
    let changes = 0
    upload.subscribe(() => changes++)
    videos[0]!.hooks.onStarted!(asset(1))
    upload.stop()
    upload.stop()
    videos[0]!.reject(new Error('cancelled'))
    await settle()
    expect(videos[0]!.hooks.signal!.aborted).toBe(true)
    expect(cancelled).toEqual([asset(1)])
    expect(released).toEqual(['blob:preview'])
    expect(changes).toBe(0)
  })

  test('a video stopped while the server is still making it is cancelled once it exists', () => {
    const { deps, videos, cancelled } = fakes()
    startMediaUpload(clip, 'video', deps).stop()
    expect(cancelled).toEqual([])
    videos[0]!.hooks.onStarted!(asset(1))
    expect(cancelled).toEqual([asset(1)])
  })

  test("after signing out the server isn't told: it wouldn't take the cancel", () => {
    const { deps, videos, cancelled } = fakes()
    const started = startMediaUpload(clip, 'video', deps)
    videos[0]!.hooks.onStarted!(asset(1))
    started.stop({ tellServer: false })
    startMediaUpload(clip, 'video', deps).stop({ tellServer: false })
    videos[1]!.hooks.onStarted!(asset(2))
    expect(cancelled).toEqual([])
  })

  test('release, once posted, drops the preview and leaves the video alone', () => {
    const { deps, videos, cancelled, released } = fakes()
    const upload = startMediaUpload(clip, 'video', deps)
    videos[0]!.hooks.onStarted!(asset(1))
    upload.release()
    upload.stop()
    expect(videos[0]!.hooks.signal!.aborted).toBe(false)
    expect(cancelled).toEqual([])
    expect(released).toEqual(['blob:preview'])
  })
})
