// Pure rules for a video post's card (components/posts/PostVideo.btsx): how tall it is, whether it may
// play by itself, and the "one video plays at a time" coordinator. The server decides who
// may play it (posts.getVideoPlayback); nothing here sees a playback ID.
import type { PostStatus } from '../../../convex/lib/validators'

/** Share of the card that must be on screen for a muted video to play by itself. */
export const AUTOPLAY_VISIBLE_SHARE = 0.5

/** How near the viewport a card must come before it asks for playback tokens and mounts its player. */
export const TOKEN_ROOT_MARGIN = '600px 0px'

/**
 * Beyond this (two viewport heights above or below) a card unmounts its player and stops
 * refreshing tokens, so a long feed never holds more than a few players. Wider than
 * TOKEN_ROOT_MARGIN, so a card near the edge doesn't mount and unmount over and over.
 */
export const PLAYER_KEEP_MARGIN = '200% 0px'

/** The tallest a card gets (portrait videos letterbox inside it) and the widest. */
const MIN_CARD_RATIO = 4 / 5
const MAX_CARD_RATIO = 2.4
const FALLBACK_RATIO = 16 / 9

/**
 * The card's width / height: the video's own (from the asset, so the card is sized before
 * anything loads and never jumps), kept between 4:5 and 2.4:1. 16:9 when it isn't known.
 */
export function cardAspectRatio(ratio: number | null): number {
  if (ratio === null || !Number.isFinite(ratio) || ratio <= 0) return FALLBACK_RATIO
  return Math.min(MAX_CARD_RATIO, Math.max(MIN_CARD_RATIO, ratio))
}

/** Muted autoplay in view, unless the person asked for less motion or to save data. */
export function canAutoplay(prefs: { reducedMotion: boolean; saveData: boolean }): boolean {
  return !prefs.reducedMotion && !prefs.saveData
}

/** What the browser says about those preferences right now. */
export function autoplayPrefs(): { reducedMotion: boolean; saveData: boolean } {
  if (typeof window === 'undefined') return { reducedMotion: true, saveData: true }
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  return {
    reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    saveData: connection?.saveData === true,
  }
}

export type VideoCardState = 'processing' | 'failed' | 'playable'

/**
 * What a video post's card shows. Only its author ever sees `processing` and `failed`
 * (the server shows nobody else a post that isn't published).
 */
export function videoCardState(status: PostStatus): VideoCardState {
  if (status === 'processing') return 'processing'
  if (status === 'published') return 'playable'
  return 'failed'
}

export interface PausablePlayer {
  pause(): void
}

/** Keeps one video playing at a time: a player that starts pauses the one before it. */
export function createPlaybackCoordinator<P extends PausablePlayer>() {
  let active: P | null = null
  return {
    claim(player: P): void {
      if (active !== null && active !== player) active.pause()
      active = player
    },
    release(player: P): void {
      if (active === player) active = null
    },
    isActive(player: P): boolean {
      return active === player
    },
    /** Pauses whatever is playing (a dialog opened over the feed). */
    pauseAll(): void {
      active?.pause()
      active = null
    },
  }
}

/** The page's one coordinator for inline videos. */
export const inlineVideoPlayback = createPlaybackCoordinator<PausablePlayer>()
