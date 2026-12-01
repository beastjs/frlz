// Uploading one video for a post: check it in the browser (the server's own rules), ask
// Convex for a Mux direct upload for this page's origin (media.createVideoUpload), then send
// the file straight to Mux in chunks with @mux/upchunk, with progress and cancel. The upload
// URL lives only in this call. @mux/upchunk is loaded on demand, the first time a video is
// picked, so it never weighs on the main bundle.
import type { Id } from '../../../convex/_generated/dataModel'
import { validateVideoFile } from '../../../convex/media/rules'
import { errorCodeOf, errorMessage } from '../errors'

/** The part of an @mux/upchunk upload this uses. */
export interface ChunkedUpload {
  on(name: 'progress' | 'success' | 'error', fn: (event: CustomEvent) => void): void
  abort(): void
}

export type CreateChunkedUpload = (options: { endpoint: string; file: File }) => ChunkedUpload

/** Loads @mux/upchunk as its own chunk. */
export async function loadUpChunk(): Promise<CreateChunkedUpload> {
  const { createUpload } = await import('@mux/upchunk')
  return (options) => createUpload({ ...options, method: 'PUT' })
}

export interface VideoUploadDeps {
  /** `media.createVideoUpload`. */
  createUpload(args: { contentType: string; size: number; origin: string }): Promise<{ assetId: Id<'media_assets'>; uploadUrl: string }>
  /** The page's `window.location.origin`; the server checks it against APP_ORIGINS. */
  origin: string
  /** Defaults to `loadUpChunk`. */
  loadChunks?: () => Promise<CreateChunkedUpload>
}

export interface VideoUploadHooks {
  /** The asset exists (so a cancel from now on must tell the server). */
  onStarted?: (assetId: Id<'media_assets'>) => void
  /** 0 to 1. */
  onProgress?: (fraction: number) => void
  signal?: AbortSignal
}

/** The file failed the browser-side check; nothing was sent. */
export class VideoFileError extends Error {}

/** Mux refused a chunk, or the network dropped it, after upchunk's retries. */
export class VideoUploadFailed extends Error {}

/** The person cancelled. */
export class VideoUploadCancelled extends Error {
  constructor() {
    super('Upload cancelled')
  }
}

/** Why this file cannot be uploaded as a video, or null. The same rules the server applies. */
export function videoFileProblem(file: Pick<File, 'type' | 'size'>): string | null {
  return validateVideoFile({ contentType: file.type, size: file.size })
}

/** True for a file the Composer should treat as a video (whatever else is wrong with it). */
export function isVideoFile(file: Pick<File, 'type'>): boolean {
  return file.type.startsWith('video/')
}

/** Uploads `file` to Mux and resolves with its asset once every byte has arrived. */
export async function uploadVideo(file: File, deps: VideoUploadDeps, hooks: VideoUploadHooks = {}): Promise<Id<'media_assets'>> {
  const { signal } = hooks
  const problem = videoFileProblem(file)
  if (problem !== null) throw new VideoFileError(problem)
  if (signal?.aborted) throw new VideoUploadCancelled()
  const [createChunked, { assetId, uploadUrl }] = await Promise.all([
    (deps.loadChunks ?? loadUpChunk)(),
    deps.createUpload({ contentType: file.type, size: file.size, origin: deps.origin }),
  ])
  hooks.onStarted?.(assetId)
  if (signal?.aborted) throw new VideoUploadCancelled()
  return await new Promise<Id<'media_assets'>>((resolve, reject) => {
    const upload = createChunked({ endpoint: uploadUrl, file })
    const onAbort = () => {
      upload.abort()
      reject(new VideoUploadCancelled())
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    upload.on('progress', (event) => {
      const percent = typeof event.detail === 'number' ? event.detail : 0
      hooks.onProgress?.(Math.min(1, Math.max(0, percent / 100)))
    })
    upload.on('success', () => {
      signal?.removeEventListener('abort', onAbort)
      hooks.onProgress?.(1)
      resolve(assetId)
    })
    upload.on('error', (event) => {
      signal?.removeEventListener('abort', onAbort)
      const detail = event.detail as { message?: unknown } | undefined
      reject(new VideoUploadFailed(typeof detail?.message === 'string' ? detail.message : 'Upload failed'))
    })
  })
}

/** One line for the person who picked the file. */
export function videoUploadErrorMessage(error: unknown): string {
  if (error instanceof VideoFileError) return error.message
  if (error instanceof VideoUploadFailed) return "The upload didn't go through. Check your connection and try again."
  const code = errorCodeOf(error)
  if (code === 'VALIDATION') {
    const message = (error as { data?: { message?: unknown } }).data?.message
    return typeof message === 'string' ? message : errorMessage(code)
  }
  if (code !== undefined) return errorMessage(code)
  return "Couldn't upload that video. Try again."
}
