// Mux Player is a large web component (hls.js, media-chrome), so it loads only when a
// watch page or a video post needs it: this dynamic import is its own chunk, never in the
// main bundle.
// Loading registers the <mux-player> custom element.

import { BARE_PLAYER_THEME_ID, DOWNLOAD_PLAYER_THEME_ID, PLAYER_THEME_ID, registerPlayerTheme } from './playerTheme'

let loading: Promise<void> | null = null

/** Loads and registers <mux-player> once. A failed load can be retried. */
export function loadMuxPlayer(): Promise<void> {
  if (loading === null) {
    loading = import('@mux/mux-player').then(registerPlayerTheme).catch((error: unknown) => {
      loading = null
      throw error
    })
  }
  return loading
}

/** The `<mux-player>` properties this app sets (attributes are used for the rest). */
export interface MuxPlayerTokens {
  playback: string
  thumbnail: string
  storyboard: string
}

/** Attribute name → value for a player; `null` removes the attribute. */
export function playerAttributes(opts: {
  playbackId: string
  streamType: 'live' | 'on-demand'
  title: string
  accentColor: string | null
  tokens: MuxPlayerTokens | null
  /** Leave autoplay off for now: a paused player's token swap mustn't start it. */
  holdAutoplay?: boolean
  /** Play again from the start at the end (a video post's card). */
  loop?: boolean
  /** How much to load before playing; unset leaves the player's default. */
  preload?: 'none' | 'metadata' | 'auto'
  download?: boolean
  /** The video alone, with no controls or messages of the player's own (a reel). */
  bare?: boolean
}): Record<string, string | null> {
  return {
    theme: opts.bare ? BARE_PLAYER_THEME_ID : opts.streamType === 'on-demand' && opts.download ? DOWNLOAD_PLAYER_THEME_ID : PLAYER_THEME_ID,
    'no-tooltips': '',
    'stream-type': opts.streamType,
    'metadata-video-title': opts.title,
    'accent-color': opts.accentColor,
    // Live joins at once (muted if the browser won't allow sound); a replay waits for Play.
    autoplay: opts.streamType === 'live' && opts.holdAutoplay !== true ? 'any' : null,
    playsinline: '',
    loop: opts.loop === true ? '' : null,
    preload: opts.preload ?? null,
    'disable-cookies': '',
    'playback-token': opts.tokens?.playback ?? null,
    'thumbnail-token': opts.tokens?.thumbnail ?? null,
    'storyboard-token': opts.tokens?.storyboard ?? null,
    // Last, so the tokens are in place before the first request.
    'playback-id': opts.playbackId,
  }
}

/** Where the video was when its tokens were swapped. */
export interface PlaybackSnapshot {
  currentTime: number
  paused: boolean
}

/**
 * What to do once the reloaded media is ready (`loadedmetadata`) after a token swap, which
 * reloads it (I1): a replay goes back to where it was; live rejoins the live edge. Either
 * plays again only if it was playing.
 */
export function resumeAfterTokenSwap(
  snapshot: PlaybackSnapshot,
  streamType: 'live' | 'on-demand',
): { seekTo: number | null; play: boolean; holdAutoplay: boolean } {
  const seekTo = streamType === 'on-demand' && snapshot.currentTime > 0 ? snapshot.currentTime : null
  // A paused live viewer stays paused: autoplay is held off until the new media is ready.
  return { seekTo, play: !snapshot.paused, holdAutoplay: snapshot.paused }
}
