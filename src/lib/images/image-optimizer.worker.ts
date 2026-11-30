import type { ImageOptimizationRequest } from './optimize-for-upload'

async function isStaticPng(file: Blob): Promise<boolean> {
  const bytes = new DataView(await file.arrayBuffer())
  if (bytes.byteLength < 8 || bytes.getUint32(0) !== 0x89504e47 || bytes.getUint32(4) !== 0x0d0a1a0a) return false

  // The animation control chunk appears before the first image data chunk in APNG.
  for (let offset = 8; offset + 12 <= bytes.byteLength;) {
    const end = offset + 12 + bytes.getUint32(offset)
    if (end > bytes.byteLength) return false
    const type = bytes.getUint32(offset + 4)
    if (type === 0x6163544c) return false // acTL
    if (type === 0x49444154) return true // IDAT
    offset = end
  }
  return false
}

async function encode({ file, maxDimension }: ImageOptimizationRequest): Promise<Blob | null> {
  if (file.type === 'image/png' && !(await isStaticPng(file))) return null

  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  let canvas: OffscreenCanvas
  try {
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d')
    if (context === null) return null
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, width, height)
  } finally {
    bitmap.close()
  }

  return await canvas.convertToBlob({ type: 'image/webp', quality: 0.82 })
}

// The caller gives each worker one job and terminates it as soon as it replies.
self.addEventListener('message', async (event: MessageEvent<ImageOptimizationRequest>) => {
  let result: Blob | null = null
  try {
    result = await encode(event.data)
  } catch {
    // Unsupported canvas APIs, decoding errors, and encoding errors keep the original.
  }
  self.postMessage(result)
})
