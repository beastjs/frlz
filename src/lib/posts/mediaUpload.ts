// One picked file on its way to a post. The upload belongs to this object, not to a
// component, so it carries on when the Composer hands it to the outbox (outbox.ts) and
// while the person moves around the app. It can be started again from the same file.
import type { Id } from '../../../convex/_generated/dataModel'
import { uploadErrorMessage } from '../media/imageUpload'
import { videoUploadErrorMessage, type VideoUploadHooks } from '../media/videoUpload'

type AssetId = Id<'media_assets'>

export interface UploadState {
  status: 'uploading' | 'ready' | 'error'
  /** 0 to 1. */
  progress: number
  /** Set once `ready`. */
  assetId: AssetId | null
  error: string | null
}

export interface MediaUploadDeps {
  /** `uploadImage`, with its server calls. */
  image(file: File, onProgress: (fraction: number) => void, signal: AbortSignal): Promise<AssetId>
  /** `uploadVideo`, with its server calls. */
  video(file: File, hooks: VideoUploadHooks): Promise<AssetId>
  /** `media.cancelVideoUpload`. */
  cancelVideo(assetId: AssetId): Promise<unknown>
  createPreview(file: File): string
  releasePreview(url: string): void
}

export interface MediaUpload {
  key: string
  kind: 'image' | 'video'
  /** Bytes. */
  size: number
  /** An object URL of the file, until `stop` or `release`. */
  previewUrl: string
  getState(): UploadState
  subscribe(listener: () => void): () => void
  /** Sends the file again from the start. */
  restart(): void
  /**
   * Gives the file up. A video is cancelled on the server too, so it is never published,
   * unless `tellServer` is false (signed out: the server wouldn't take it).
   */
  stop(opts?: { tellServer?: boolean }): void
  /** It is on a post now: only the preview goes. */
  release(): void
}

interface Attempt {
  controller: AbortController
  /** A video's asset, known before any byte is sent. */
  videoAsset: AssetId | null
  tellServer: boolean
}

export function startMediaUpload(file: File, kind: 'image' | 'video', deps: MediaUploadDeps): MediaUpload {
  const previewUrl = deps.createPreview(file)
  const listeners = new Set<() => void>()
  let state: UploadState
  let attempt: Attempt
  let ended = false

  const set = (next: UploadState) => {
    state = next
    for (const listener of [...listeners]) listener()
  }

  const cancelOnServer = (assetId: AssetId) => void deps.cancelVideo(assetId).catch(() => {})

  const begin = () => {
    const current: Attempt = { controller: new AbortController(), videoAsset: null, tellServer: true }
    const { signal } = current.controller
    attempt = current
    const onProgress = (progress: number) => {
      if (!signal.aborted) set({ ...state, progress })
    }
    const sent = kind === 'image'
      ? deps.image(file, onProgress, signal)
      : deps.video(file, {
          signal,
          onProgress,
          onStarted: (assetId) => {
            current.videoAsset = assetId
            // Given up while the server was still making it: cancel it there too, so no
            // pending asset or open Mux upload is left behind.
            if (signal.aborted && current.tellServer) cancelOnServer(assetId)
          },
        })
    sent.then(
      (assetId) => {
        if (!signal.aborted) set({ status: 'ready', progress: 1, assetId, error: null })
      },
      (error: unknown) => {
        const message = kind === 'image' ? uploadErrorMessage : videoUploadErrorMessage
        if (!signal.aborted) set({ ...state, status: 'error', assetId: null, error: message(error) })
      },
    )
  }

  const abandon = (tellServer: boolean) => {
    attempt.tellServer = tellServer
    attempt.controller.abort()
    if (tellServer && attempt.videoAsset !== null) cancelOnServer(attempt.videoAsset)
  }

  const end = (): boolean => {
    if (ended) return false
    ended = true
    listeners.clear()
    deps.releasePreview(previewUrl)
    return true
  }

  state = { status: 'uploading', progress: 0, assetId: null, error: null }
  begin()

  return {
    key: crypto.randomUUID(),
    kind,
    size: file.size,
    previewUrl,
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    restart() {
      if (ended) return
      abandon(true)
      begin()
      set({ status: 'uploading', progress: 0, assetId: null, error: null })
    },
    stop({ tellServer = true } = {}) {
      if (end()) abandon(tellServer)
    },
    release() {
      end()
    },
  }
}
