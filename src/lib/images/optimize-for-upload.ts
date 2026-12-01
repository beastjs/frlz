const DEFAULT_MAX_DIMENSION = 2048
const OPTIMIZATION_TIMEOUT_MS = 8000

export interface ImageOptimizationRequest {
  file: Blob
  maxDimension: number
}

export interface ImageOptimizationOptions {
  maxDimension?: number
  signal?: AbortSignal
}

// Composer can pick ten photos at once. Decode only one at a time to bound memory use.
let previousJob = Promise.resolve()

function convertInWorker(request: ImageOptimizationRequest, signal?: AbortSignal): Promise<Blob | null> {
  return new Promise((resolve) => {
    let worker: Worker
    try {
      worker = new Worker(new URL('./image-optimizer.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      resolve(null)
      return
    }

    const stop = () => finish(null)
    const timeout = setTimeout(stop, OPTIMIZATION_TIMEOUT_MS)
    function finish(result: Blob | null) {
      clearTimeout(timeout)
      signal?.removeEventListener('abort', stop)
      worker.terminate()
      resolve(result)
    }

    worker.onmessage = ({ data }: MessageEvent<unknown>) => finish(data instanceof Blob ? data : null)
    worker.onerror = stop
    worker.onmessageerror = stop
    signal?.addEventListener('abort', stop, { once: true })
    try {
      worker.postMessage(request)
    } catch {
      stop()
    }
  })
}

export async function optimizeForUpload(file: Blob, { maxDimension = DEFAULT_MAX_DIMENSION, signal }: ImageOptimizationOptions = {}): Promise<Blob> {
  signal?.throwIfAborted()
  // Keep GIF and WebP as supplied. Both can contain animation.
  if (typeof Worker === 'undefined' || (file.type !== 'image/jpeg' && file.type !== 'image/png')) return file

  const job = previousJob.then(() => {
    signal?.throwIfAborted()
    return convertInWorker({ file, maxDimension }, signal)
  })
  previousJob = job.then(() => {}, () => {})

  const optimized = await job
  signal?.throwIfAborted()
  // Canvas may fall back to PNG when WebP encoding is unavailable.
  if (optimized?.type !== 'image/webp' || optimized.size === 0 || optimized.size >= file.size) return file
  return optimized
}
