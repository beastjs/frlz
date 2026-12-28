// Playing the reel in view, and the sound it plays with.
import { createStore } from 'zustand/vanilla'

/** Whether the person wants sound. Off at each app load; once on, it stays on for the next reels. */
export const reelSound = createStore<{ on: boolean }>()(() => ({ on: false }))

/**
 * How much of a reel's video to load ahead: the one in view all it can, a neighbour enough
 * to start at once. Saving data, none of it until the person has pressed play.
 */
export function reelPreload({ active, saveData, asked }: { active: boolean; saveData: boolean; asked: boolean }): 'none' | 'metadata' | 'auto' {
  if (saveData && !asked) return 'none'
  return active ? 'auto' : 'metadata'
}

/** What the page can do with the reel in view: Space toggles it, the sound button mutes its video. */
export interface ReelControls {
  /** Null until its player exists. */
  media: HTMLMediaElement | null
  toggle(): void
}

/** Turn a video's sound on or off. On is never silent, whatever its volume was left at. */
export function setSound(media: { muted: boolean; volume: number }, on: boolean): void {
  if (on && media.volume === 0) media.volume = 1
  media.muted = !on
}

const refused = (error: unknown) => error instanceof DOMException && error.name === 'NotAllowedError'

/**
 * Play with sound if it is on, and muted if the browser refuses that. `blocked` when it
 * isn't playing: the browser refused both, or a pause or a reload got there first.
 */
export async function playReel(
  media: { muted: boolean; volume: number; play(): Promise<void> },
  soundOn: boolean,
): Promise<'sound' | 'muted' | 'blocked'> {
  setSound(media, soundOn)
  try {
    await media.play()
    return soundOn ? 'sound' : 'muted'
  } catch (error) {
    if (!soundOn || !refused(error)) return 'blocked'
  }
  return playReel(media, false)
}
