import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { api } from '../_generated/api'
import type { Id } from '../_generated/dataModel'
import { errorCode, setup, signUp, type Test, type TestAs } from '../test/helpers.testing'
import { IMAGE_MAX_BYTES } from './rules'

// Fake R2 credentials: presigning is local HMAC work, so no request leaves the test.
beforeEach(() => {
  vi.stubEnv('R2_BUCKET', 'test-bucket')
  vi.stubEnv('R2_ENDPOINT', 'https://test-account.r2.cloudflarestorage.com')
  vi.stubEnv('R2_ACCESS_KEY_ID', 'test-access-key')
  vi.stubEnv('R2_SECRET_ACCESS_KEY', 'test-secret-key')
  vi.stubEnv('CONVEX_SITE_URL', 'https://test-deployment.convex.site')
})
afterEach(() => {
  vi.unstubAllEnvs()
})

const JPEG = { contentType: 'image/jpeg', size: 120_000 }

/** Upload URL, then confirm: what ImageUpload does around the PUT to R2. */
async function uploadImage(as: TestAs, file = JPEG): Promise<Id<'media_assets'>> {
  const { assetId } = await as.mutation(api.media.createImageUploadUrl, file)
  await as.mutation(api.media.confirmImageUpload, { assetId })
  return assetId
}

async function assetOf(t: Test, assetId: Id<'media_assets'>) {
  return await t.run((ctx) => ctx.db.get('media_assets', assetId))
}

describe('createImageUploadUrl', () => {
  test('rejects non-image content type', async () => {
    const t = setup()
    const { as } = await signUp(t, 'ana')
    for (const contentType of ['application/pdf', 'image/svg+xml', 'video/mp4', 'image/heic', '']) {
      expect(await errorCode(as.mutation(api.media.createImageUploadUrl, { contentType, size: 1000 }))).toBe(
        'VALIDATION'
      )
    }
    expect(await t.run((ctx) => ctx.db.query('media_assets').collect())).toEqual([])
  })

  test('rejects files over 10 MB', async () => {
    const t = setup()
    const { as } = await signUp(t, 'ana')
    for (const size of [IMAGE_MAX_BYTES + 1, 15 * 1024 * 1024, 0, -1, 1.5]) {
      expect(await errorCode(as.mutation(api.media.createImageUploadUrl, { contentType: 'image/png', size }))).toBe(
        'VALIDATION'
      )
    }
    await as.mutation(api.media.createImageUploadUrl, { contentType: 'image/png', size: IMAGE_MAX_BYTES })
  })

  test('accepts JPEG, PNG, WebP and GIF', async () => {
    const t = setup()
    const { as } = await signUp(t, 'ana')
    for (const contentType of ['image/jpeg', 'image/png', 'image/webp', 'image/gif']) {
      await as.mutation(api.media.createImageUploadUrl, { contentType, size: 1000 })
    }
  })

  test('records a pending image owned by the caller', async () => {
    const t = setup()
    const { as, userId } = await signUp(t, 'ana')
    const { assetId } = await as.mutation(api.media.createImageUploadUrl, JPEG)
    expect(await assetOf(t, assetId)).toMatchObject({
      ownerId: userId,
      kind: 'image',
      status: 'pending',
      contentType: 'image/jpeg',
      size: 120_000,
      r2Key: expect.stringMatching(/^images\/.+/)
    })
  })

  test('signs a PUT bound to the declared type and size', async () => {
    const t = setup()
    const { as } = await signUp(t, 'ana')
    const { uploadUrl } = await as.mutation(api.media.createImageUploadUrl, JPEG)
    const url = new URL(uploadUrl)
    expect(url.origin).toBe('https://test-bucket.test-account.r2.cloudflarestorage.com')
    expect(url.pathname).toMatch(/^\/images\//)
    expect(url.searchParams.get('X-Amz-SignedHeaders')?.split(';')).toEqual(
      expect.arrayContaining(['content-length', 'content-type', 'host'])
    )
  })

  test('requires an active signed-in caller', async () => {
    const t = setup()
    expect(await errorCode(t.mutation(api.media.createImageUploadUrl, JPEG))).toBe('UNAUTHENTICATED')
    const { as, userId } = await signUp(t, 'ana')
    await t.run((ctx) => ctx.db.patch('users', userId, { status: 'suspended' }))
    expect(await errorCode(as.mutation(api.media.createImageUploadUrl, JPEG))).toBe('ACCOUNT_SUSPENDED')
  })
})

describe('confirmImageUpload', () => {
  test("marks the owner's upload ready", async () => {
    const t = setup()
    const { as } = await signUp(t, 'ana')
    const { assetId } = await as.mutation(api.media.createImageUploadUrl, JPEG)
    expect(await as.mutation(api.media.confirmImageUpload, { assetId })).toEqual({ assetId })
    expect(await assetOf(t, assetId)).toMatchObject({ status: 'ready' })
    // Confirming twice is harmless.
    expect(await as.mutation(api.media.confirmImageUpload, { assetId })).toEqual({ assetId })
  })

  test('confirm by non-owner is FORBIDDEN', async () => {
    const t = setup()
    const ana = await signUp(t, 'ana')
    const ben = await signUp(t, 'ben')
    const { assetId } = await ana.as.mutation(api.media.createImageUploadUrl, JPEG)
    expect(await errorCode(ben.as.mutation(api.media.confirmImageUpload, { assetId }))).toBe('FORBIDDEN')
    expect(await assetOf(t, assetId)).toMatchObject({ status: 'pending' })
  })

  test('unknown asset is NOT_FOUND; a video is not an image', async () => {
    const t = setup()
    const { as, userId } = await signUp(t, 'ana')
    const assetId = await uploadImage(as)
    await t.run((ctx) => ctx.db.delete('media_assets', assetId))
    expect(await errorCode(as.mutation(api.media.confirmImageUpload, { assetId }))).toBe('NOT_FOUND')

    const videoId = await t.run((ctx) =>
      ctx.db.insert('media_assets', {
        ownerId: userId,
        kind: 'video',
        status: 'pending',
        contentType: 'video/mp4',
        size: 1000,
        createdAt: Date.now()
      })
    )
    expect(await errorCode(as.mutation(api.media.confirmImageUpload, { assetId: videoId }))).toBe('VALIDATION')
  })

  test('requires a signed-in caller', async () => {
    const t = setup()
    const { as } = await signUp(t, 'ana')
    const { assetId } = await as.mutation(api.media.createImageUploadUrl, JPEG)
    expect(await errorCode(t.mutation(api.media.confirmImageUpload, { assetId }))).toBe('UNAUTHENTICATED')
  })
})

describe('avatars and covers', () => {
  test('updateMe sets avatar and cover; profiles return their stable /img/ URLs', async () => {
    const t = setup()
    const { as } = await signUp(t, 'ana')
    const avatarAssetId = await uploadImage(as)
    const coverAssetId = await uploadImage(as, { contentType: 'image/png', size: 2_000_000 })
    await as.mutation(api.users.updateMe, { avatarAssetId, coverAssetId })

    const [profile] = await t.run((ctx) => ctx.db.query('profiles').collect())
    expect(profile).toMatchObject({ avatarAssetId, coverAssetId })

    const me = (await as.query(api.users.me, {}))?.profile
    expect(me?.avatarUrl).toBe(`https://test-deployment.convex.site/img/${avatarAssetId}`)
    expect(me?.coverUrl).toBe(`https://test-deployment.convex.site/img/${coverAssetId}`)
    const visitor = await t.query(api.users.getByUsername, { username: 'ana' })
    expect(visitor?.avatarUrl).toBe(`https://test-deployment.convex.site/img/${avatarAssetId}`)
  })

  test('the image URL never changes, so cached query results never go stale', async () => {
    const t = setup()
    const { as } = await signUp(t, 'ana')
    await as.mutation(api.users.updateMe, { avatarAssetId: await uploadImage(as) })
    const first = (await as.query(api.users.me, {}))?.profile?.avatarUrl
    await as.mutation(api.users.updateMe, { bio: 'Painter.' })
    const second = (await as.query(api.users.me, {}))?.profile?.avatarUrl
    expect(second).toBe(first)
  })

  test("someone else's image is FORBIDDEN", async () => {
    const t = setup()
    const ana = await signUp(t, 'ana')
    const ben = await signUp(t, 'ben')
    const anasImage = await uploadImage(ana.as)
    expect(await errorCode(ben.as.mutation(api.users.updateMe, { avatarAssetId: anasImage }))).toBe('FORBIDDEN')
    expect(await errorCode(ben.as.mutation(api.users.updateMe, { coverAssetId: anasImage }))).toBe('FORBIDDEN')
  })

  test('an unconfirmed upload or a video is rejected', async () => {
    const t = setup()
    const { as, userId } = await signUp(t, 'ana')
    const { assetId: pending } = await as.mutation(api.media.createImageUploadUrl, JPEG)
    expect(await errorCode(as.mutation(api.users.updateMe, { avatarAssetId: pending }))).toBe('VALIDATION')

    const video = await t.run((ctx) =>
      ctx.db.insert('media_assets', {
        ownerId: userId,
        kind: 'video',
        status: 'ready',
        contentType: 'video/mp4',
        size: 1000,
        createdAt: Date.now()
      })
    )
    expect(await errorCode(as.mutation(api.users.updateMe, { coverAssetId: video }))).toBe('VALIDATION')
    const [profile] = await t.run((ctx) => ctx.db.query('profiles').collect())
    expect(profile.avatarAssetId).toBeUndefined()
    expect(profile.coverAssetId).toBeUndefined()
  })

  test('a deleted asset is NOT_FOUND', async () => {
    const t = setup()
    const { as } = await signUp(t, 'ana')
    const assetId = await uploadImage(as)
    await t.run((ctx) => ctx.db.delete('media_assets', assetId))
    expect(await errorCode(as.mutation(api.users.updateMe, { avatarAssetId: assetId }))).toBe('NOT_FOUND')
  })

  test('URLs are null without R2 configuration rather than breaking profiles', async () => {
    const t = setup()
    const { as } = await signUp(t, 'ana')
    await as.mutation(api.users.updateMe, { avatarAssetId: await uploadImage(as) })
    vi.unstubAllEnvs()
    vi.stubEnv('R2_BUCKET', '')
    expect((await as.query(api.users.me, {}))?.profile?.avatarUrl).toBeNull()
  })
})

describe('GET /img/<assetId>', () => {
  test('redirects a ready image to a fresh, short-lived R2 URL', async () => {
    const t = setup()
    const { as } = await signUp(t, 'ana')
    const assetId = await uploadImage(as)
    const asset = await assetOf(t, assetId)

    const response = await t.fetch(`/img/${assetId}`, { method: 'GET' })
    expect(response.status).toBe(302)
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=300')
    const location = new URL(response.headers.get('Location') ?? '')
    expect(location.origin).toBe('https://test-bucket.test-account.r2.cloudflarestorage.com')
    expect(location.pathname).toBe(`/${asset?.r2Key}`)
    expect(location.searchParams.get('X-Amz-Expires')).toBe('3600')
  })

  test('reuses the signed URL after the redirect cache expires, until the signing window rolls over', async () => {
    const t = setup()
    const { as } = await signUp(t, 'ana')
    const assetId = await uploadImage(as)
    const location = async () => (await t.fetch(`/img/${assetId}`)).headers.get('Location')
    const now = vi.spyOn(Date, 'now')
    try {
      now.mockReturnValue(Date.parse('2026-12-03T00:01:00Z'))
      const first = await location()
      expect(first).not.toBeNull()
      now.mockReturnValue(Date.parse('2026-12-03T00:07:00Z'))
      expect(await location()).toBe(first)
      now.mockReturnValue(Date.parse('2026-12-03T00:15:00Z'))
      expect(await location()).not.toBe(first)
    } finally {
      now.mockRestore()
    }
  })

  test('is 404 for a missing, pending or video asset, or a bad id', async () => {
    const t = setup()
    const { as, userId } = await signUp(t, 'ana')
    const { assetId: pending } = await as.mutation(api.media.createImageUploadUrl, JPEG)
    const deleted = await uploadImage(as)
    await t.run((ctx) => ctx.db.delete('media_assets', deleted))
    const video = await t.run((ctx) =>
      ctx.db.insert('media_assets', {
        ownerId: userId,
        kind: 'video',
        status: 'ready',
        contentType: 'video/mp4',
        size: 1000,
        createdAt: Date.now()
      })
    )
    for (const path of [`/img/${pending}`, `/img/${deleted}`, `/img/${video}`, '/img/not-an-id', '/img/']) {
      const response = await t.fetch(path, { method: 'GET' })
      expect(response.status, path).toBe(404)
      expect(response.headers.get('Location'), path).toBeNull()
      expect(response.headers.get('Cache-Control'), path).toBe('no-store')
    }
  })
})
