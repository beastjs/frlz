// The Composer's state and rules, kept here (not in the .btsx) so they are typechecked
// and tested: which picked files are taken, how each upload is tracked, and whether the
// post can go. The server applies the same rules (convex/posts/rules.ts). A post has
// images or one video, never both.
import type { Id } from '../../../convex/_generated/dataModel'
import type { PostType, PostVisibility } from '../../../convex/lib/validators'
import { postTextLength } from '../../../convex/posts/parse'
import { POST_MEDIA_MAX, POST_TEXT_MAX, postContentProblem, postTextProblem, postTypeFor } from '../../../convex/posts/rules'
import type { SessionStatus } from '../auth/guard'
import { errorCodeOf, errorMessage } from '../errors'
import { imageFileProblem } from '../media/imageUpload'
import { videoFileProblem } from '../media/videoUpload'

/** The character counter turns to a warning from here. */
export const COMPOSER_WARN_AT = POST_TEXT_MAX - 200

export interface ComposerImage {
  key: string
  /** An object URL of the picked file, shown at once. */
  previewUrl: string
  status: 'uploading' | 'ready' | 'error'
  /** 0 to 1. */
  progress: number
  assetId: Id<'media_assets'> | null
  error: string | null
}

export type ComposerImagesAction =
  | { type: 'add'; images: { key: string; previewUrl: string }[] }
  | { type: 'progress'; key: string; progress: number }
  | { type: 'uploaded'; key: string; assetId: Id<'media_assets'> }
  | { type: 'failed'; key: string; error: string }
  | { type: 'remove'; key: string }
  | { type: 'reset' }

function update(state: ComposerImage[], key: string, change: Partial<ComposerImage>): ComposerImage[] {
  if (!state.some((image) => image.key === key)) return state
  return state.map((image) => (image.key === key ? { ...image, ...change } : image))
}

/** The images in the order they were added. News about a removed image is ignored. */
export function composerImagesReducer(state: ComposerImage[], action: ComposerImagesAction): ComposerImage[] {
  switch (action.type) {
    case 'add':
      return [
        ...state,
        ...action.images.map((image) => ({ ...image, status: 'uploading' as const, progress: 0, assetId: null, error: null })),
      ]
    case 'progress':
      return update(state, action.key, { progress: action.progress })
    case 'uploaded':
      return update(state, action.key, { status: 'ready', progress: 1, assetId: action.assetId })
    case 'failed':
      return update(state, action.key, { status: 'error', error: action.error })
    case 'remove':
      return state.filter((image) => image.key !== action.key)
    case 'reset':
      return []
  }
}

/**
 * Which of the picked `files` to upload (indexes), given `current` images already in
 * the post: images that pass the browser check, up to the free slots. `problem` says
 * why any were left out (the first reason found).
 */
export function acceptImageFiles(files: readonly { type: string; size: number }[], current: number): { accepted: number[]; problem: string | null } {
  const accepted: number[] = []
  let problem: string | null = null
  for (const [index, file] of files.entries()) {
    const fileProblem = imageFileProblem(file)
    if (fileProblem !== null) {
      problem ??= fileProblem
    } else if (current + accepted.length >= POST_MEDIA_MAX) {
      problem ??= `Add up to ${POST_MEDIA_MAX} images.`
    } else {
      accepted.push(index)
    }
  }
  return { accepted, problem }
}

/** The post's video while it uploads to Mux (the Composer holds at most one). */
export interface ComposerVideo {
  key: string
  /** An object URL of the picked file, for the preview. */
  previewUrl: string
  status: 'uploading' | 'ready' | 'error'
  /** 0 to 1. */
  progress: number
  /** Known once Convex made the upload (`started`), before any byte is sent. */
  assetId: Id<'media_assets'> | null
  error: string | null
}

export type ComposerVideoAction =
  | { type: 'pick'; key: string; previewUrl: string }
  | { type: 'started'; key: string; assetId: Id<'media_assets'> }
  | { type: 'progress'; key: string; progress: number }
  | { type: 'uploaded'; key: string }
  | { type: 'failed'; key: string; error: string }
  | { type: 'clear' }

/** The video being uploaded. News about a video that was removed or replaced is ignored. */
export function composerVideoReducer(state: ComposerVideo | null, action: ComposerVideoAction): ComposerVideo | null {
  if (action.type === 'pick') return { key: action.key, previewUrl: action.previewUrl, status: 'uploading', progress: 0, assetId: null, error: null }
  if (action.type === 'clear') return null
  if (state === null || state.key !== action.key) return state
  switch (action.type) {
    case 'started':
      return { ...state, assetId: action.assetId }
    case 'progress':
      return { ...state, progress: action.progress }
    case 'uploaded':
      return { ...state, status: 'ready', progress: 1 }
    case 'failed':
      return { ...state, status: 'error', error: action.error }
  }
}

/** Why `file` can't be this post's video, given `imageCount` images and whether it has one already. */
export function pickVideoProblem(file: { type: string; size: number }, imageCount: number, hasVideo: boolean): string | null {
  if (imageCount > 0) return 'A post can have images or one video, not both.'
  if (hasVideo) return 'A post can have one video.'
  return videoFileProblem(file)
}

/** What the progress bar says. At 100% Mux still has to accept the last chunk. */
export function uploadProgressLabel(fraction: number): string {
  if (fraction >= 1) return 'Finishing…'
  return `Uploading… ${Math.floor(Math.max(0, fraction) * 100)}%`
}

export type CounterLevel = 'normal' | 'warn' | 'over'

function counterLevel(length: number): CounterLevel {
  if (length > POST_TEXT_MAX) return 'over'
  return length >= COMPOSER_WARN_AT ? 'warn' : 'normal'
}

export interface ComposerSummary {
  type: PostType
  mediaIds: Id<'media_assets'>[]
  length: number
  /** Characters left; negative when over. */
  remaining: number
  counter: CounterLevel
  uploading: boolean
  /** What stops the post, worth saying; null while it is just empty or uploading. */
  problem: string | null
  canPost: boolean
}

/**
 * Whether `text` and `images` (or `video`) can be posted now (`pending`: a post is already
 * on its way). A video can be posted once every byte has reached Mux; Mux then processes it.
 */
export function composerSummary(
  text: string,
  images: readonly ComposerImage[],
  pending: boolean,
  video: ComposerVideo | null = null,
): ComposerSummary {
  const trimmed = text.trim()
  const length = postTextLength(trimmed)
  const videoReady = video !== null && video.status === 'ready' && video.assetId !== null
  const mediaIds =
    video !== null
      ? videoReady
        ? [video.assetId!]
        : []
      : images.flatMap((image) => (image.status === 'ready' && image.assetId !== null ? [image.assetId] : []))
  const type = postTypeFor(mediaIds.length, video !== null)
  const uploading = video !== null ? video.status === 'uploading' : images.some((image) => image.status === 'uploading')
  const failed = video !== null ? video.status === 'error' : images.some((image) => image.status === 'error')
  const empty = trimmed === '' && images.length === 0 && video === null
  const contentProblem = postContentProblem(type, trimmed, mediaIds.length)
  const failure = video !== null ? "Remove the video that didn't upload." : "Remove the images that didn't upload."
  const problem = failed ? failure : empty || uploading ? null : contentProblem
  return {
    type,
    mediaIds,
    length,
    remaining: POST_TEXT_MAX - length,
    counter: counterLevel(length),
    uploading,
    problem,
    canPost: !pending && !uploading && !failed && contentProblem === null,
  }
}

export interface EditSummary {
  length: number
  remaining: number
  counter: CounterLevel
  problem: string | null
  canSave: boolean
  changes: { text?: string; visibility?: PostVisibility }
}

/** The edit dialog: what changed against `saved`, and whether it can be saved. */
export function editSummary(
  type: PostType,
  text: string,
  visibility: PostVisibility,
  saved: { text: string; visibility: PostVisibility },
): EditSummary {
  const trimmed = text.trim()
  const length = postTextLength(trimmed)
  const changes: EditSummary['changes'] = {}
  if (trimmed !== saved.text) changes.text = trimmed
  if (visibility !== saved.visibility) changes.visibility = visibility
  const problem = changes.text === undefined ? null : postTextProblem(type, trimmed)
  return {
    length,
    remaining: POST_TEXT_MAX - length,
    counter: counterLevel(length),
    problem,
    canSave: problem === null && Object.keys(changes).length > 0,
    changes,
  }
}

/** One line for a failed create or update: the server's reason for a VALIDATION error. */
export function postErrorMessage(error: unknown): string {
  const code = errorCodeOf(error)
  if (code === undefined) return "Couldn't post that. Try again."
  if (code === 'VALIDATION') {
    const message = (error as { data?: { message?: unknown } }).data?.message
    if (typeof message === 'string') return message
  }
  return errorMessage(code)
}

/**
 * Whether a Composer draft written by `owner` (a user id; null before anyone wrote one)
 * must be discarded now that the session shows `current` (null when signed out). A draft
 * belongs to the account that wrote it: on a shared device, the next account must never
 * see it, its image previews or its uploads. While the session is still loading or
 * failed, who is signed in isn't known yet, so nothing is discarded.
 */
export function draftNeedsReset(owner: string | null, current: string | null, status: SessionStatus): boolean {
  if (status === 'loading' || status === 'error') return false
  return owner !== current
}
