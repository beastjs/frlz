import { ConvexError } from 'convex/values'
import { describe, expect, test } from 'vitest'
import {
  FLOATS_MAX,
  FLOATS_FROM_OTHERS_MAX,
  OTHERS_STAGGER_MS,
  LIVE_REACTIONS,
  createTapBucket,
  floatsToSpawn,
  floatMotion,
  reconcileTotals,
  shownTotals,
  tapFailure,
  TAP_COOLDOWN_FALLBACK_MS,
  type LiveTotals,
} from './reactions'

const totals = (love: number, fire: number, clap: number): LiveTotals => ({ love, fire, clap })
const none = totals(0, 0, 0)

describe('LIVE_REACTIONS', () => {
  test('the three live reactions, in the bar order, each with a name to say', () => {
    expect(LIVE_REACTIONS.map((reaction) => reaction.type)).toEqual(['love', 'fire', 'clap'])
    expect(LIVE_REACTIONS.map((reaction) => reaction.label)).toEqual(['Send love', 'Send fire', 'Send applause'])
    for (const reaction of LIVE_REACTIONS) expect(reaction.emoji.length).toBeGreaterThan(0)
  })
})

describe('reconcileTotals (delta to floats)', () => {
  test("others' reactions are the change in the totals", () => {
    const { others, pending } = reconcileTotals(totals(3, 1, 0), totals(5, 1, 4), none)
    expect(others).toEqual(totals(2, 0, 4))
    expect(pending).toEqual(none)
  })

  test('your own taps still in flight are not floated again', () => {
    // You tapped love twice (already floated); the update carries those two and one more.
    const { others, pending } = reconcileTotals(totals(10, 0, 0), totals(13, 0, 0), totals(2, 0, 0))
    expect(others).toEqual(totals(1, 0, 0))
    expect(pending).toEqual(none)
  })

  test('taps the server has not counted yet stay pending', () => {
    const { others, pending } = reconcileTotals(totals(10, 0, 0), totals(11, 2, 0), totals(3, 0, 1))
    expect(others).toEqual(totals(0, 2, 0))
    expect(pending).toEqual(totals(2, 0, 1))
  })

  test('a total that goes down (never expected) floats nothing', () => {
    expect(reconcileTotals(totals(5, 5, 5), totals(4, 5, 5), totals(1, 0, 0))).toEqual({ others: none, pending: totals(1, 0, 0) })
  })
})

describe('shownTotals', () => {
  test('the server totals plus your taps it has not counted yet', () => {
    expect(shownTotals(totals(10, 2, 0), totals(1, 0, 3))).toEqual(totals(11, 2, 3))
  })
})

describe('floatsToSpawn (the float cap)', () => {
  test('your own tap floats while fewer than FLOATS_MAX are showing', () => {
    expect(FLOATS_MAX).toBe(12)
    expect(floatsToSpawn({ active: 0, own: 'love', others: none })).toEqual(['love'])
    expect(floatsToSpawn({ active: FLOATS_MAX - 1, own: 'fire', others: none })).toEqual(['fire'])
    expect(floatsToSpawn({ active: FLOATS_MAX, own: 'fire', others: none })).toEqual([])
  })

  test("others' floats leave room for yours and drop the rest", () => {
    expect(FLOATS_FROM_OTHERS_MAX).toBeLessThan(FLOATS_MAX)
    const burst = floatsToSpawn({ active: 0, own: null, others: totals(40, 30, 20) })
    expect(burst).toHaveLength(FLOATS_FROM_OTHERS_MAX)
    expect(floatsToSpawn({ active: FLOATS_FROM_OTHERS_MAX - 2, own: null, others: totals(5, 0, 0) })).toEqual(['love', 'love'])
    expect(floatsToSpawn({ active: FLOATS_FROM_OTHERS_MAX, own: null, others: totals(5, 5, 5) })).toEqual([])
  })

  test('a mixed burst interleaves the types, so one type never hides the others', () => {
    expect(floatsToSpawn({ active: 0, own: null, others: totals(3, 1, 2) })).toEqual(['love', 'fire', 'clap', 'love', 'clap', 'love'])
    expect(floatsToSpawn({ active: 5, own: null, others: totals(9, 9, 9) })).toEqual(['love', 'fire', 'clap', 'love'])
  })
})

describe('OTHERS_STAGGER_MS', () => {
  test('a burst from others enters 60-80 ms apart', () => {
    expect(OTHERS_STAGGER_MS).toBeGreaterThanOrEqual(60)
    expect(OTHERS_STAGGER_MS).toBeLessThanOrEqual(80)
  })
})

describe('floatMotion', () => {
  test('a randomised drift within bounds: up, sideways, a slight turn, never from nothing', () => {
    for (const r of [0, 0.25, 0.5, 0.999]) {
      const motion = floatMotion(() => r)
      expect(motion.rise).toBeGreaterThanOrEqual(140)
      expect(motion.rise).toBeLessThanOrEqual(200)
      expect(Math.abs(motion.drift)).toBeLessThanOrEqual(28)
      expect(Math.abs(motion.turn)).toBeLessThanOrEqual(16)
      expect(motion.duration).toBeGreaterThanOrEqual(1200)
      expect(motion.duration).toBeLessThanOrEqual(1500)
      expect(motion.startScale).toBeGreaterThanOrEqual(0.8)
      expect(motion.startScale).toBeLessThanOrEqual(0.9)
    }
    expect(floatMotion(() => 0).drift).toBeLessThan(0)
    expect(floatMotion(() => 0.999).drift).toBeGreaterThan(0)
  })
})

describe('createTapBucket', () => {
  test('5 taps a second, the 6th waits for a token (as the server counts)', () => {
    const bucket = createTapBucket()
    const t0 = 1_000_000
    for (let i = 0; i < 5; i += 1) expect(bucket.take(t0)).toEqual({ ok: true })
    const refused = bucket.take(t0)
    expect(refused.ok).toBe(false)
    expect(refused.ok === false && refused.retryAfter).toBe(200)
    expect(bucket.take(t0 + 199).ok).toBe(false)
    expect(bucket.take(t0 + 200)).toEqual({ ok: true })
    // A full second later the bucket is full again, and never fuller than 5.
    for (let i = 0; i < 5; i += 1) expect(bucket.take(t0 + 5_000).ok).toBe(true)
    expect(bucket.take(t0 + 5_000).ok).toBe(false)
  })

  test('the server saying wait empties it until then', () => {
    const bucket = createTapBucket()
    bucket.hold(1_000, 600)
    const refused = bucket.take(1_100)
    expect(refused).toEqual({ ok: false, retryAfter: 500 })
    expect(bucket.take(1_600).ok).toBe(true)
  })
})

describe('tapFailure', () => {
  test('rate limited waits retryAfter; everything else is silent', () => {
    expect(tapFailure(new ConvexError({ code: 'RATE_LIMITED', retryAfter: 180 }))).toEqual({ kind: 'cooldown', retryAfter: 180 })
    expect(tapFailure(new ConvexError({ code: 'RATE_LIMITED' }))).toEqual({ kind: 'cooldown', retryAfter: TAP_COOLDOWN_FALLBACK_MS })
    expect(tapFailure(new ConvexError({ code: 'FORBIDDEN', message: 'Reactions are closed' }))).toEqual({ kind: 'silent' })
    expect(tapFailure(new Error('offline'))).toEqual({ kind: 'silent' })
  })
})
