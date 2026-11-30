import { describe, expect, test, vi } from 'vitest'
import type { Id } from '../../../convex/_generated/dataModel'
import { imageFileProblem, PutFailedError, uploadErrorMessage, uploadImage, type UploadDeps } from './imageUpload'
import { optimizeForUpload } from '../images/optimize-for-upload'

vi.mock('../images/optimize-for-upload', () => ({
  optimizeForUpload: vi.fn(async (file: File) => file),
}))

const MB = 1024 * 1024
const file = (type: string, size: number) => ({ type, size }) as unknown as File

function fakeDeps(overrides: Partial<UploadDeps> = {}) {
  const calls: string[] = []
  const deps: UploadDeps = {
    createUploadUrl: vi.fn(async (args) => {
      calls.push(`create ${args.contentType} ${args.size}`)
      return { assetId: 'asset-1' as Id<'media_assets'>, uploadUrl: 'https://r2.example/put' }
    }),
    put: vi.fn(async (url, _body, onProgress) => {
      calls.push(`put ${url}`)
      onProgress(0.5)
      onProgress(1)
    }),
    confirm: vi.fn(async ({ assetId }) => {
      calls.push(`confirm ${assetId}`)
      return { assetId }
    }),
    ...overrides,
  }
  return { deps, calls }
}

describe('imageFileProblem', () => {
  test('accepts JPEG, PNG, WebP and GIF up to 10 MB', () => {
    for (const type of ['image/jpeg', 'image/png', 'image/webp', 'image/gif']) {
      expect(imageFileProblem(file(type, 10 * MB))).toBeNull()
    }
  })

  test('explains a PDF, an SVG, an unknown type and a 15 MB image', () => {
    expect(imageFileProblem(file('application/pdf', 1000))).toMatch(/JPG, PNG, WebP or GIF/)
    expect(imageFileProblem(file('image/svg+xml', 1000))).toMatch(/JPG, PNG, WebP or GIF/)
    expect(imageFileProblem(file('', 1000))).toMatch(/JPG, PNG, WebP or GIF/)
    expect(imageFileProblem(file('image/jpeg', 15 * MB))).toMatch(/10 MB/)
  })
})

describe('uploadImage', () => {
  test('signs and uploads the optimized bytes', async () => {
    const { deps, calls } = fakeDeps()
    const original = file('image/jpeg', 2000)
    const optimized = new Blob(['webp'], { type: 'image/webp' })
    vi.mocked(optimizeForUpload).mockResolvedValueOnce(optimized)

    await uploadImage(original, deps, () => {}, { maxDimension: 512 })

    expect(optimizeForUpload).toHaveBeenLastCalledWith(original, { maxDimension: 512 })
    expect(calls).toEqual(['create image/webp 4', 'put https://r2.example/put', 'confirm asset-1'])
    expect(deps.put).toHaveBeenCalledWith('https://r2.example/put', optimized, expect.any(Function))
  })

  test('cancelling during optimization skips URL creation and upload', async () => {
    const { deps } = fakeDeps()
    const controller = new AbortController()
    vi.mocked(optimizeForUpload).mockImplementationOnce(async (file) => {
      controller.abort()
      return file
    })

    await expect(uploadImage(file('image/jpeg', 2000), deps, () => {}, { signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' })
    expect(deps.createUploadUrl).not.toHaveBeenCalled()
    expect(deps.put).not.toHaveBeenCalled()
  })

  test('cancelling while the signed URL is requested skips the PUT', async () => {
    const controller = new AbortController()
    const { deps } = fakeDeps({
      createUploadUrl: async () => {
        controller.abort()
        return { assetId: 'asset-1' as Id<'media_assets'>, uploadUrl: 'https://r2.example/put' }
      },
    })

    await expect(uploadImage(file('image/png', 2000), deps, () => {}, { signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' })
    expect(deps.put).not.toHaveBeenCalled()
    expect(deps.confirm).not.toHaveBeenCalled()
  })

  test('asks for a URL, PUTs the file, then confirms it', async () => {
    const { deps, calls } = fakeDeps()
    const progress: number[] = []
    const assetId = await uploadImage(file('image/png', 2000), deps, (fraction) => progress.push(fraction))
    expect(assetId).toBe('asset-1')
    expect(calls).toEqual(['create image/png 2000', 'put https://r2.example/put', 'confirm asset-1'])
    expect(progress).toEqual([0.5, 1])
  })

  test('a file that fails the check never reaches the server', async () => {
    const { deps } = fakeDeps()
    await expect(uploadImage(file('application/pdf', 2000), deps, () => {})).rejects.toThrow(/JPG, PNG, WebP or GIF/)
    await expect(uploadImage(file('image/jpeg', 15 * MB), deps, () => {})).rejects.toThrow(/10 MB/)
    expect(deps.createUploadUrl).not.toHaveBeenCalled()
  })

  test('a failed PUT is not confirmed', async () => {
    const { deps } = fakeDeps({
      put: vi.fn(async () => {
        throw new PutFailedError(403)
      }),
    })
    await expect(uploadImage(file('image/png', 2000), deps, () => {})).rejects.toBeInstanceOf(PutFailedError)
    expect(deps.confirm).not.toHaveBeenCalled()
  })
})

describe('uploadErrorMessage', () => {
  test('uses the check, the server message, or connection advice', () => {
    expect(uploadErrorMessage(new Error('x'))).toBe("Couldn't upload that image. Try again.")
    expect(uploadErrorMessage(new PutFailedError(0))).toMatch(/connection/)
    expect(uploadErrorMessage({ data: { code: 'VALIDATION', message: 'Choose an image up to 10 MB.' } })).toBe(
      'Choose an image up to 10 MB.',
    )
    expect(uploadErrorMessage({ data: { code: 'RATE_LIMITED' } })).toMatch(/going a little fast/)
  })

  test('an image the browser refused before upload keeps its own message', async () => {
    const { deps } = fakeDeps()
    const error = await uploadImage(file('application/pdf', 1), deps, () => {}).catch((err: unknown) => err)
    expect(uploadErrorMessage(error)).toBe('Choose a JPG, PNG, WebP or GIF image.')
  })
})
