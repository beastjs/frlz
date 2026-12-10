import { authenticatedFetch, getCurrentUser } from '@/lib/firebase'
import { optimizeForUpload } from '@/lib/images/optimize-for-upload'
import { isImageContentType } from '@@/convex/media/rules'
import { MESSAGE_FILE_CHUNK_BYTES, messageImageType } from '@@/convex/messages/attachmentRules'

export interface MessageAttachment {
  name: string
  size: number
  url: string
  isImage: boolean
}

export async function encodeMessageFile(file: File) {
  const image = await draftMessageImage(file)
  const body = image === null ? file : await optimizeForUpload(image)
  const name = image !== null && body.type !== image.type ? `${file.name.replace(/\.[^./]+$/, '')}.webp` : file.name
  const chunks: ArrayBuffer[] = []
  for (let offset = 0; offset < body.size; offset += MESSAGE_FILE_CHUNK_BYTES) {
    chunks.push(await body.slice(offset, offset + MESSAGE_FILE_CHUNK_BYTES).arrayBuffer())
  }
  return { name, chunks, isImage: image !== null }
}

export function formatMessageFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${Number((bytes / (1024 * 1024)).toFixed(1))} MB`
}

export async function draftMessageImage(file: File): Promise<Blob | null> {
  const contentType = await messageImageType(file)
  return contentType === null ? null : file.slice(0, file.size, contentType)
}

export async function fetchMessageImage(url: string, signal: AbortSignal, allowAnonymous = false): Promise<Blob> {
  const preview = new URL(url)
  preview.searchParams.set('preview', '1')
  const request = allowAnonymous && getCurrentUser() === null ? fetch : authenticatedFetch
  const response = await request(preview, { cache: 'no-store', signal })
  if (!response.ok || !isImageContentType(response.headers.get('Content-Type') ?? '')) {
    throw new Error('This image preview is unavailable.')
  }
  return response.blob()
}

export async function downloadMessageFile({ name, url }: MessageAttachment): Promise<void> {
  const response = await authenticatedFetch(url, { cache: 'no-store' })
  if (response.status === 404) throw new Error('This attachment is unavailable.')
  if (!response.ok) throw new Error('The download failed. Try again.')
  const objectUrl = URL.createObjectURL(await response.blob())
  const link = document.createElement('a')
  link.href = objectUrl
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  // Leave the URL alive while the browser starts the download.
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000)
}
