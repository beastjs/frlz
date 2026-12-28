// The profile Media grid's tiles (components/posts/MediaTile.btsx).
import type { PlaybackTokens } from '../../../convex/live/types'
import type { MediaTileView } from '../../../convex/posts/types'

/** A video's length as a player shows it (`0:42`, `12:05`, `1:02:05`), or null when it isn't known. */
export function videoLength(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return null
  const total = Math.max(1, Math.round(seconds))
  const two = (value: number) => String(value).padStart(2, '0')
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = two(total % 60)
  return hours > 0 ? `${hours}:${two(minutes)}:${rest}` : `${minutes}:${rest}`
}

/** A frame of the video, opened by its thumbnail token (posts.getVideoPlayback checks who may have one). */
export function videoStillUrl({ playbackId, tokens }: PlaybackTokens): string {
  return `https://image.mux.com/${playbackId}/thumbnail.webp?token=${tokens.thumbnail}`
}

/** `Photo`, `3 photos` or `Video`. */
export function mediaTileKind({ type, mediaCount }: Pick<MediaTileView, 'type' | 'mediaCount'>): string {
  if (type === 'video') return 'Video'
  return mediaCount > 1 ? `${mediaCount} photos` : 'Photo'
}

/** What a tile's link says: `Video, 0:42, Dec 3, 2026`, `3 photos, Dec 3, 2026`. */
export function mediaTileLabel(tile: Pick<MediaTileView, 'type' | 'processing' | 'mediaCount' | 'durationSeconds' | 'createdAt'>): string {
  const date = new Date(tile.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  const detail = tile.processing ? 'processing' : videoLength(tile.durationSeconds)
  return [mediaTileKind(tile), detail, date].filter((part) => part !== null).join(', ')
}
