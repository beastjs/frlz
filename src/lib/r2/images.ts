export const IMAGE_MAX_BYTES = 10 * 1024 * 1024
export const STORAGE_PREFIX = 'images/' as const

export const IMAGE_FORMATS = [
  { contentType: 'image/webp', extension: 'webp' },
  { contentType: 'image/avif', extension: 'avif' },
  { contentType: 'image/jpeg', extension: 'jpg' },
  { contentType: 'image/png', extension: 'png' }
] as const

export type ImageContentType = (typeof IMAGE_FORMATS)[number]['contentType']

const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export const isUploadId = (value: string) => ID_PATTERN.test(value)
export const isCaptureId = (value: string) => ID_PATTERN.test(value)

export const isImageContentType = (value: string): value is ImageContentType =>
  IMAGE_FORMATS.some((format) => format.contentType === value)

export const getImageExtension = (contentType: ImageContentType) =>
  IMAGE_FORMATS.find((format) => format.contentType === contentType)?.extension ?? 'webp'

export const getImageContentType = (objectKey: string): ImageContentType | null =>
  IMAGE_FORMATS.find((format) => objectKey.endsWith(`.${format.extension}`))?.contentType ?? null
