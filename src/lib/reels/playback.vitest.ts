import { describe, expect, test } from 'vitest'
import { playReel, reelPreload, reelSound, setSound } from './playback'

/** A video whose browser refuses some plays, noting each try and whether it had sound. */
function video(refuse: (muted: boolean) => string | null) {
  const tries: ('sound' | 'muted')[] = []
  return {
    muted: true,
    volume: 1,
    tries,
    async play() {
      tries.push(this.muted ? 'muted' : 'sound')
      const reason = refuse(this.muted)
      if (reason !== null) throw new DOMException('refused', reason)
    },
  }
}

describe('reelPreload', () => {
  test('loads the reel in view, and enough of its neighbours to start at once', () => {
    expect(reelPreload({ active: true, saveData: false, asked: false })).toBe('auto')
    expect(reelPreload({ active: false, saveData: false, asked: false })).toBe('metadata')
  })

  test('saving data, loads no video until they press play', () => {
    expect(reelPreload({ active: true, saveData: true, asked: false })).toBe('none')
    expect(reelPreload({ active: false, saveData: true, asked: false })).toBe('none')
    expect(reelPreload({ active: true, saveData: true, asked: true })).toBe('auto')
  })
})

describe('setSound', () => {
  test('sound on is never silent', () => {
    const media = { muted: true, volume: 0 }
    setSound(media, true)
    expect(media).toEqual({ muted: false, volume: 1 })
  })

  test('a volume that can be heard is kept, and turning sound off only mutes', () => {
    const media = { muted: true, volume: 0.3 }
    setSound(media, true)
    expect(media).toEqual({ muted: false, volume: 0.3 })
    setSound(media, false)
    expect(media).toEqual({ muted: true, volume: 0.3 })
  })
})

describe('playReel', () => {
  test('is heard even if the volume was at 0', async () => {
    const media = video(() => null)
    media.volume = 0
    expect(await playReel(media, true)).toBe('sound')
    expect(media.volume).toBeGreaterThan(0)
  })

  test('plays with sound when it is on', async () => {
    const media = video(() => null)
    expect(await playReel(media, true)).toBe('sound')
    expect(media.muted).toBe(false)
  })

  test('plays muted when sound is off', async () => {
    const media = video(() => null)
    media.muted = false
    expect(await playReel(media, false)).toBe('muted')
    expect(media.muted).toBe(true)
  })

  test('plays muted when the browser refuses sound', async () => {
    const media = video((muted) => (muted ? null : 'NotAllowedError'))
    expect(await playReel(media, true)).toBe('muted')
    expect(media.muted).toBe(true)
    expect(media.tries).toEqual(['sound', 'muted'])
  })

  test('is blocked when the browser refuses both, asking muted only once', async () => {
    const media = video(() => 'NotAllowedError')
    expect(await playReel(media, true)).toBe('blocked')
    expect(media.tries).toEqual(['sound', 'muted'])
    const quiet = video(() => 'NotAllowedError')
    expect(await playReel(quiet, false)).toBe('blocked')
    expect(quiet.tries).toEqual(['muted'])
  })

  test("a play cut short by a pause isn't a refusal: it neither mutes nor plays again", async () => {
    const media = video(() => 'AbortError')
    expect(await playReel(media, true)).toBe('blocked')
    expect(media.muted).toBe(false)
    expect(media.tries).toEqual(['sound'])
  })
})

test('sound is off when the app loads', () => {
  expect(reelSound.getState()).toEqual({ on: false })
})
