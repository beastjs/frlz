// The Composer's state and rules, kept here (not in the .btsx) so they are typechecked
// and tested: which picked files are taken and whether the post can go. The server applies the same rules (convex/posts/rules.ts). A post has
// images or one video, never both.
import type { Id } from '../../../convex/_generated/dataModel'
import type { PostType, PostVisibility } from '../../../convex/lib/validators'
import { postTextLength } from '../../../convex/posts/parse'
import { POST_MEDIA_MAX, POST_TEXT_MAX, postContentProblem, postTextProblem, postTypeFor } from '../../../convex/posts/rules'
import { isReelVideo } from '../../../convex/reels/rules'
import type { SessionStatus } from '../auth/guard'
import { errorCodeOf, errorMessage } from '../errors'
import { imageFileProblem } from '../media/imageUpload'
import { isVideoFile, videoFileProblem } from '../media/videoUpload'
import { IMAGE_ACCEPT, VIDEO_ACCEPT } from '../../../convex/media/rules'
import type { MediaUpload, UploadState } from './mediaUpload'

/** The character counter turns to a warning from here. */
export const COMPOSER_WARN_AT = POST_TEXT_MAX - 200

/** A picked file as the Composer shows it. */
export interface ComposerMedia extends UploadState {
  key: string
  /** An object URL of the picked file, shown at once. */
  previewUrl: string
}

export function composerMedia(upload: MediaUpload): ComposerMedia {
  return { ...upload.getState(), key: upload.key, previewUrl: upload.previewUrl }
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

/** Why `file` can't be this post's video, given `imageCount` images and whether it has one already. */
export function pickVideoProblem(file: { type: string; size: number }, imageCount: number, hasVideo: boolean): string | null {
  if (imageCount > 0) return 'A post can have images or one video, not both.'
  if (hasVideo) return 'A post can have one video.'
  return videoFileProblem(file)
}

/** The same picker starts either kind of post. Once images are attached, only more
 * images fit; a video fills the post's media slot until it's removed. */
export const POST_ATTACHMENT_ACCEPT = `${IMAGE_ACCEPT},${VIDEO_ACCEPT}`

export function attachmentAccept(imageCount: number): string {
  return imageCount > 0 ? IMAGE_ACCEPT : POST_ATTACHMENT_ACCEPT
}

export type AttachmentSelection = {
  kind: 'image' | 'video'
  accepted: number[]
  problem: string | null
}

/** Validate a selection (including drag/drop) before starting any uploads. A mixed
 * image/video selection is deliberately rejected rather than silently discarding files. */
export function selectAttachments(files: readonly { type: string; size: number }[], imageCount: number, hasVideo: boolean): AttachmentSelection {
  const videos = files.filter(isVideoFile)
  if (videos.length > 0) {
    const problem = videos.length > 1
      ? 'A post can have one video.'
      : files.length !== 1
        ? 'A post can have images or one video, not both.'
        : pickVideoProblem(videos[0]!, imageCount, hasVideo)
    return { kind: 'video', accepted: problem === null ? [0] : [], problem }
  }
  if (hasVideo) return { kind: 'image', accepted: [], problem: 'A post can have images or one video, not both.' }
  return { kind: 'image', ...acceptImageFiles(files, imageCount) }
}

/** What the progress bar says. At 100% Mux still has to accept the last chunk. */
export function uploadProgressLabel(fraction: number): string {
  if (fraction >= 1) return 'Finishing…'
  return `Uploading… ${Math.floor(Math.max(0, fraction) * 100)}%`
}

/**
 * Said when the post will be in Reels too. A forecast from what the browser reads in the
 * file (`video`: null while it hasn't); the server decides once the video is processed.
 */
export function reelNote(video: { durationSeconds: number; aspectRatio: number } | null, visibility: PostVisibility, isPrivate: boolean): string | null {
  if (video === null || visibility !== 'public' || isPrivate) return null
  return isReelVideo(video) ? 'This will also appear in Reels' : null
}

export type CounterLevel = 'normal' | 'warn' | 'over'

function counterLevel(length: number): CounterLevel {
  if (length > POST_TEXT_MAX) return 'over'
  return length >= COMPOSER_WARN_AT ? 'warn' : 'normal'
}

export interface ComposerSummary {
  type: PostType
  /** The uploads that have finished. */
  mediaIds: Id<'media_assets'>[]
  length: number
  /** Characters left; negative when over. */
  remaining: number
  counter: CounterLevel
  uploading: boolean
  /** What stops the post, worth saying; null while it is just empty. */
  problem: string | null
  canPost: boolean
}

/**
 * Whether `text` and `images` (or `video`) can be posted now (`pending`: the post is being
 * made). Files still `uploading` don't hold it back: the outbox posts it once they are there.
 */
export function composerSummary(
  text: string,
  images: readonly ComposerMedia[],
  pending: boolean,
  video: ComposerMedia | null = null,
): ComposerSummary {
  const trimmed = text.trim()
  const length = postTextLength(trimmed)
  const media = video !== null ? [video] : images
  const mediaIds = media.flatMap((item) => (item.status === 'ready' && item.assetId !== null ? [item.assetId] : []))
  const type = postTypeFor(media.length, video !== null)
  const uploading = media.some((item) => item.status === 'uploading')
  const failed = media.some((item) => item.status === 'error')
  const empty = trimmed === '' && media.length === 0
  const contentProblem = postContentProblem(type, trimmed, media.length)
  const failure = video !== null ? "Remove the video that didn't upload." : "Remove the images that didn't upload."
  const problem = failed ? failure : empty ? null : contentProblem
  return {
    type,
    mediaIds,
    length,
    remaining: POST_TEXT_MAX - length,
    counter: counterLevel(length),
    uploading,
    problem,
    canPost: !pending && !failed && contentProblem === null,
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
 * Whether what `owner` wrote (a Firebase uid; null before anyone wrote anything) must be
 * discarded now that `current` is signed in (null when nobody is). A draft belongs to the
 * account that wrote it: on a shared device, the next account must never see it, its image
 * previews or its uploads. The uid changes the moment someone else signs in, before their
 * account loads (or fails to), and stays the same while one account loads again.
 */
export function draftNeedsReset(owner: string | null, current: string | null): boolean {
  return owner !== current
}
