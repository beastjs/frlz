import { describe, expect, test } from 'vitest'
import type { Id } from '../../../convex/_generated/dataModel'
import {
  COMPOSER_WARN_AT,
  acceptImageFiles,
  composerImagesReducer,
  composerSummary,
  composerVideoReducer,
  draftNeedsReset,
  pickVideoProblem,
  uploadProgressLabel,
  type ComposerVideo,
  editSummary,
  postErrorMessage,
  type ComposerImage,
} from './composer'
import { mediaGrid } from './mediaGrid'
import { hashtagPath, postPath } from './paths'
import { fullPostTime, relativePostTime } from './time'

const asset = (n: number) => `asset-${n}` as Id<'media_assets'>
const file = (type: string, size: number) => ({ type, size })

function images(...statuses: ComposerImage['status'][]): ComposerImage[] {
  return statuses.map((status, i) => ({
    key: `k${i}`,
    previewUrl: `blob:${i}`,
    status,
    progress: status === 'ready' ? 1 : 0,
    assetId: status === 'ready' ? asset(i) : null,
    error: status === 'error' ? 'Nope' : null,
  }))
}

describe('paths', () => {
  test('post and hashtag pages', () => {
    expect(postPath('abc123')).toBe('/p/abc123')
    expect(hashtagPath('café')).toBe('/tag/caf%C3%A9')
  })
})

describe('relativePostTime', () => {
  const now = Date.UTC(2026, 10, 26, 12, 0, 0)
  test('short forms by age', () => {
    expect(relativePostTime(now - 10_000, now)).toBe('now')
    expect(relativePostTime(now + 5_000, now)).toBe('now')
    expect(relativePostTime(now - 5 * 60_000, now)).toBe('5m')
    expect(relativePostTime(now - 3 * 3_600_000, now)).toBe('3h')
    expect(relativePostTime(now - 2 * 86_400_000, now)).toBe('2d')
  })

  test('a date after a week, with the year once it differs', () => {
    expect(relativePostTime(Date.UTC(2026, 2, 4, 12), now, 'UTC')).toBe('Mar 4')
    expect(relativePostTime(Date.UTC(2025, 2, 4, 12), now, 'UTC')).toBe('Mar 4, 2025')
  })

  test('full time for the tooltip and the post page', () => {
    expect(fullPostTime(Date.UTC(2026, 2, 4, 15, 5), 'UTC')).toBe('Mar 4, 2026, 3:05 PM')
  })
})

describe('acceptImageFiles', () => {
  test('takes images up to the free slots and explains the rest', () => {
    const picked = [file('image/png', 100), file('application/pdf', 100), file('image/jpeg', 100)]
    expect(acceptImageFiles(picked, 0)).toEqual({ accepted: [0, 2], problem: 'Choose a JPG, PNG, WebP or GIF image.' })
    expect(acceptImageFiles(picked, 9)).toEqual({ accepted: [0], problem: 'Choose a JPG, PNG, WebP or GIF image.' })
    expect(acceptImageFiles([file('image/png', 1), file('image/png', 1)], 9)).toEqual({ accepted: [0], problem: 'Add up to 10 images.' })
    expect(acceptImageFiles([file('image/png', 1)], 10)).toEqual({ accepted: [], problem: 'Add up to 10 images.' })
    expect(acceptImageFiles([file('image/png', 11 * 1024 * 1024)], 0)).toEqual({ accepted: [], problem: 'Choose an image up to 10 MB.' })
    expect(acceptImageFiles([], 0)).toEqual({ accepted: [], problem: null })
  })
})

describe('composerImagesReducer', () => {
  test('adds, tracks progress, finishes, fails and removes in order', () => {
    let state = composerImagesReducer([], { type: 'add', images: [{ key: 'a', previewUrl: 'blob:a' }, { key: 'b', previewUrl: 'blob:b' }] })
    expect(state.map((image) => [image.key, image.status])).toEqual([['a', 'uploading'], ['b', 'uploading']])
    state = composerImagesReducer(state, { type: 'progress', key: 'a', progress: 0.5 })
    state = composerImagesReducer(state, { type: 'uploaded', key: 'a', assetId: asset(1) })
    state = composerImagesReducer(state, { type: 'failed', key: 'b', error: 'Upload failed' })
    expect(state).toEqual([
      { key: 'a', previewUrl: 'blob:a', status: 'ready', progress: 1, assetId: asset(1), error: null },
      { key: 'b', previewUrl: 'blob:b', status: 'error', progress: 0, assetId: null, error: 'Upload failed' },
    ])
    state = composerImagesReducer(state, { type: 'remove', key: 'a' })
    expect(state.map((image) => image.key)).toEqual(['b'])
    // Late news about a removed image changes nothing.
    expect(composerImagesReducer(state, { type: 'uploaded', key: 'a', assetId: asset(1) })).toBe(state)
    expect(composerImagesReducer(state, { type: 'reset' })).toEqual([])
  })
})

describe('composerSummary', () => {
  test('a text post is ready once it has text', () => {
    expect(composerSummary('', [], false)).toMatchObject({ canPost: false, problem: null, type: 'text' })
    expect(composerSummary('  ', [], false)).toMatchObject({ canPost: false, problem: null })
    expect(composerSummary('Hello', [], false)).toMatchObject({ canPost: true, problem: null, length: 5, counter: 'normal' })
  })

  test('the type follows the ready images', () => {
    expect(composerSummary('', images('ready'), false)).toMatchObject({ canPost: true, type: 'image', mediaIds: [asset(0)] })
    expect(composerSummary('', images('ready', 'ready', 'ready'), false)).toMatchObject({ canPost: true, type: 'carousel' })
  })

  test('waits for uploads and asks you to clear failed ones', () => {
    expect(composerSummary('Hi', images('ready', 'uploading'), false)).toMatchObject({ canPost: false, problem: null, uploading: true })
    expect(composerSummary('Hi', images('ready', 'error'), false)).toMatchObject({
      canPost: false,
      problem: "Remove the images that didn't upload.",
    })
  })

  test('the counter warns near the limit and blocks past it', () => {
    expect(composerSummary('x'.repeat(COMPOSER_WARN_AT), [], false)).toMatchObject({ counter: 'warn', canPost: true, remaining: 2000 - COMPOSER_WARN_AT })
    expect(composerSummary('x'.repeat(2001), [], false)).toMatchObject({
      counter: 'over',
      canPost: false,
      remaining: -1,
      problem: 'Posts can be up to 2,000 characters.',
    })
    expect(composerSummary('😀'.repeat(2000), [], false)).toMatchObject({ counter: 'warn', canPost: true, length: 2000 })
  })

  test('nothing posts twice', () => {
    expect(composerSummary('Hello', [], true).canPost).toBe(false)
  })
})

function video(status: ComposerVideo['status']): ComposerVideo {
  return { key: 'v', previewUrl: 'blob:v', status, progress: status === 'ready' ? 1 : 0.4, assetId: status === 'uploading' ? null : asset(9), error: status === 'error' ? 'Nope' : null }
}

describe('composer video', () => {
  test('one video and no images', () => {
    expect(pickVideoProblem(file('video/mp4', 10), 0, false)).toBeNull()
    expect(pickVideoProblem(file('video/mp4', 10), 2, false)).toBe('A post can have images or one video, not both.')
    expect(pickVideoProblem(file('video/mp4', 10), 0, true)).toBe('A post can have one video.')
    expect(pickVideoProblem(file('video/mp4', 3 * 1024 ** 3), 0, false)).toBe('Choose a video up to 2 GB.')
  })

  test('the reducer follows one upload and ignores news about a replaced one', () => {
    let state = composerVideoReducer(null, { type: 'pick', key: 'a', previewUrl: 'blob:a' })
    expect(state).toMatchObject({ key: 'a', status: 'uploading', progress: 0, assetId: null })
    state = composerVideoReducer(state, { type: 'started', key: 'a', assetId: asset(1) })
    state = composerVideoReducer(state, { type: 'progress', key: 'a', progress: 0.5 })
    expect(state).toMatchObject({ status: 'uploading', progress: 0.5, assetId: asset(1) })
    expect(composerVideoReducer(state, { type: 'progress', key: 'b', progress: 0.9 })).toBe(state)
    expect(composerVideoReducer(state, { type: 'uploaded', key: 'a' })).toMatchObject({ status: 'ready', progress: 1, assetId: asset(1) })
    expect(composerVideoReducer(state, { type: 'failed', key: 'a', error: 'Nope' })).toMatchObject({ status: 'error', error: 'Nope' })
    expect(composerVideoReducer(state, { type: 'clear' })).toBeNull()
  })

  test('a video post can go once its upload is done', () => {
    expect(composerSummary('', [], false, video('uploading'))).toMatchObject({ type: 'video', canPost: false, uploading: true, problem: null, mediaIds: [] })
    expect(composerSummary('', [], false, video('ready'))).toMatchObject({ type: 'video', canPost: true, mediaIds: [asset(9)] })
    expect(composerSummary('A caption', [], false, video('ready'))).toMatchObject({ canPost: true })
    expect(composerSummary('', [], false, video('error'))).toMatchObject({ canPost: false, problem: "Remove the video that didn't upload." })
    expect(composerSummary('', [], true, video('ready')).canPost).toBe(false)
  })

  test('progress reads as a percentage', () => {
    expect(uploadProgressLabel(0)).toBe('Uploading… 0%')
    expect(uploadProgressLabel(0.426)).toBe('Uploading… 42%')
    expect(uploadProgressLabel(1)).toBe('Finishing…')
  })
})

describe('editSummary', () => {
  test('a text post keeps its text; a caption may go; nothing changed means nothing to save', () => {
    expect(editSummary('text', 'Hi', 'public', { text: 'Hi', visibility: 'public' }).canSave).toBe(false)
    expect(editSummary('text', 'Hi there', 'public', { text: 'Hi', visibility: 'public' })).toMatchObject({ canSave: true, changes: { text: 'Hi there' } })
    expect(editSummary('text', 'Hi', 'followers', { text: 'Hi', visibility: 'public' })).toMatchObject({ canSave: true, changes: { visibility: 'followers' } })
    expect(editSummary('text', '  ', 'public', { text: 'Hi', visibility: 'public' })).toMatchObject({ canSave: false, problem: 'Write something first.' })
    expect(editSummary('image', '', 'public', { text: 'Caption', visibility: 'public' })).toMatchObject({ canSave: true, changes: { text: '' } })
  })
})

describe('mediaGrid', () => {
  test('one to four tiles fill the frame; more show a count on the fourth', () => {
    expect(mediaGrid(0, false).tiles).toEqual([])
    expect(mediaGrid(1, false).tiles).toHaveLength(1)
    expect(mediaGrid(3, false).tiles.map((tile) => tile.index)).toEqual([0, 1, 2])
    const six = mediaGrid(6, false)
    expect(six.tiles.map((tile) => tile.index)).toEqual([0, 1, 2, 3])
    expect(six.tiles[3].more).toBe(2)
    expect(six.tiles.slice(0, 3).every((tile) => tile.more === 0)).toBe(true)
  })

  test('the post page shows every image', () => {
    const ten = mediaGrid(10, true)
    expect(ten.tiles.map((tile) => tile.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(ten.tiles.every((tile) => tile.more === 0)).toBe(true)
  })
})

describe('postErrorMessage', () => {
  test("uses the server's reason for a validation error, friendly copy otherwise", () => {
    expect(postErrorMessage({ data: { code: 'VALIDATION', message: 'Posts can be up to 2,000 characters.' } })).toBe(
      'Posts can be up to 2,000 characters.',
    )
    expect(postErrorMessage({ data: { code: 'VALIDATION' } })).toMatch(/need fixing/)
    expect(postErrorMessage({ data: { code: 'FORBIDDEN' } })).toMatch(/permission/)
    expect(postErrorMessage(new Error('network'))).toBe("Couldn't post that. Try again.")
  })
})

describe('draftNeedsReset', () => {
  test("a draft belongs to the account that wrote it: another account, or signing out, discards it", () => {
    expect(draftNeedsReset('ana', 'ana', 'ready')).toBe(false)
    expect(draftNeedsReset('ana', 'ben', 'ready')).toBe(true)
    expect(draftNeedsReset('ana', null, 'signedOut')).toBe(true)
    expect(draftNeedsReset('ana', 'ben', 'needsUsername')).toBe(true)
    // The first account to appear takes over the (empty) draft.
    expect(draftNeedsReset(null, 'ana', 'ready')).toBe(true)
    expect(draftNeedsReset(null, null, 'signedOut')).toBe(false)
  })

  test('while the session is still being worked out, nothing is discarded', () => {
    expect(draftNeedsReset('ana', null, 'loading')).toBe(false)
    expect(draftNeedsReset('ana', null, 'error')).toBe(false)
  })
})
