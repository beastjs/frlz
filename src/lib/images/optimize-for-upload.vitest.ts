import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { optimizeForUpload } from './optimize-for-upload'

class TestWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null
  onerror: (() => void) | null = null
  postMessage = vi.fn()
  terminate = vi.fn()

  constructor() {
    workers.push(this)
  }
}

const workers: TestWorker[] = []
const jpeg = new Blob(['original photo'], { type: 'image/jpeg' })
const webp = new Blob(['small'], { type: 'image/webp' })

beforeEach(() => {
  workers.length = 0
  vi.stubGlobal('Worker', TestWorker)
})

afterEach(() => vi.unstubAllGlobals())

test('bypasses GIF and existing WebP so animated files retain their frames', async () => {
  for (const type of ['image/gif', 'image/webp']) {
    const original = new Blob(['animated'], { type })
    await expect(optimizeForUpload(original)).resolves.toBe(original)
  }
  expect(workers).toHaveLength(0)
})

test.each([
  new Blob(['implicit PNG fallback'], { type: 'image/png' }),
  new Blob(['larger than the original photo'], { type: 'image/webp' }),
  new Blob([], { type: 'image/webp' }),
])('keeps valid original bytes when the result is unusable or larger', async (result) => {
  const optimized = optimizeForUpload(jpeg)
  await vi.waitFor(() => expect(workers).toHaveLength(1))
  workers[0]!.onmessage?.({ data: result })
  await expect(optimized).resolves.toBe(jpeg)
  expect(workers[0]!.terminate).toHaveBeenCalledOnce()
})

test('runs a single worker and skips files cancelled while waiting', async () => {
  const controller = new AbortController()
  const first = optimizeForUpload(jpeg)
  const second = optimizeForUpload(jpeg, { signal: controller.signal })
  const cancelled = expect(second).rejects.toMatchObject({ name: 'AbortError' })
  await vi.waitFor(() => expect(workers).toHaveLength(1))
  controller.abort()
  workers[0]!.onmessage?.({ data: webp })
  await expect(first).resolves.toBe(webp)
  await cancelled
  expect(workers).toHaveLength(1)
})

test('terminates a running worker on cancellation', async () => {
  const controller = new AbortController()
  const active = optimizeForUpload(jpeg, { signal: controller.signal })
  const cancelled = expect(active).rejects.toMatchObject({ name: 'AbortError' })
  await vi.waitFor(() => expect(workers).toHaveLength(1))
  controller.abort()
  await cancelled
  expect(workers[0]!.terminate).toHaveBeenCalledOnce()
})
