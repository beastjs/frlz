import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getImageContentType, getImageExtension, isUploadId } from './images'

const uploadId = '550e8400-e29b-41d4-a716-446655440000'
const firstCaptureId = '96c6bc92-61e2-46ab-a9c0-6e5443bd18c2'
const secondCaptureId = '130411f4-e45b-4d92-a96c-3b5b3d210dda'

test(' upload IDs and object keys reject unsafe paths', () => {
  assert.equal(isUploadId(uploadId), true)
  assert.equal(isUploadId('../s'), false)
})

test(' image formats map content types to canonical object-key extensions', () => {
  assert.equal(getImageExtension('image/webp'), 'webp')
  assert.equal(getImageExtension('image/jpeg'), 'jpg')
  assert.equal(getImageExtension('image/png'), 'png')
  assert.equal(getImageContentType(`s/${uploadId}/1-front-${firstCaptureId}.webp`), 'image/webp')
  assert.equal(getImageContentType(`s/${uploadId}/1-front-${firstCaptureId}.jpg`), 'image/jpeg')
  assert.equal(getImageContentType(`s/${uploadId}/1-front-${firstCaptureId}.png`), 'image/png')
  assert.equal(getImageContentType(`s/${uploadId}/1-front-${firstCaptureId}.gif`), null)
})
