// Uploading one image: check it in the browser, get a signed URL from Convex, PUT the
// file straight to R2 with progress, then confirm it. ImageUpload.btsx drives this.
import type { Id } from '../../../convex/_generated/dataModel'
import { validateImageFile } from '../../../convex/media/rules'
import { errorCodeOf, errorMessage } from '../errors'

export interface UploadDeps {
  /** `media.createImageUploadUrl`. */
  createUploadUrl(args: { contentType: string; size: number }): Promise<{ assetId: Id<'media_assets'>; uploadUrl: string }>
  /** Sends the bytes; reports progress as a fraction from 0 to 1. */
  put(url: string, body: Blob, onProgress: (fraction: number) => void): Promise<void>
  /** `media.confirmImageUpload`. */
  confirm(args: { assetId: Id<'media_assets'> }): Promise<{ assetId: Id<'media_assets'> }>
}

/** The file failed the browser-side check; nothing was sent. */
export class ImageFileError extends Error {}

/** R2 refused the PUT, or the network dropped it (`status` 0). */
export class PutFailedError extends Error {
  constructor(readonly status: number) {
    super(`Upload failed (${status})`)
  }
}

/** Why this file cannot be uploaded, or null. The same rules the server applies. */
export function imageFileProblem(file: Pick<File, 'type' | 'size'>): string | null {
  return validateImageFile({ contentType: file.type, size: file.size })
}

/** Uploads `file` and resolves with its confirmed asset id, ready for `users.updateMe`. */
export async function uploadImage(
  file: File,
  deps: UploadDeps,
  onProgress: (fraction: number) => void,
): Promise<Id<'media_assets'>> {
  const problem = imageFileProblem(file)
  if (problem !== null) throw new ImageFileError(problem)
  const { assetId, uploadUrl } = await deps.createUploadUrl({ contentType: file.type, size: file.size })
  await deps.put(uploadUrl, file, onProgress)
  await deps.confirm({ assetId })
  return assetId
}

/** One line for the person who picked the file. */
export function uploadErrorMessage(error: unknown): string {
  if (error instanceof ImageFileError) return error.message
  if (error instanceof PutFailedError) return "The upload didn't go through. Check your connection and try again."
  const code = errorCodeOf(error)
  if (code === 'VALIDATION') {
    const message = (error as { data?: { message?: unknown } }).data?.message
    return typeof message === 'string' ? message : errorMessage(code)
  }
  if (code !== undefined) return errorMessage(code)
  return "Couldn't upload that image. Try again."
}

/**
 * PUT with upload progress (fetch cannot report it). The Content-Type must match the
 * signed URL; the browser sets Content-Length from the file. Abort with `signal`.
 */
export function putWithProgress(
  url: string,
  body: Blob,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', url)
    xhr.setRequestHeader('Content-Type', body.type)
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total)
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(1)
        resolve()
      } else {
        reject(new PutFailedError(xhr.status))
      }
    }
    xhr.onerror = () => reject(new PutFailedError(0))
    xhr.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'))
    signal?.addEventListener('abort', () => xhr.abort(), { once: true })
    xhr.send(body)
  })
}
