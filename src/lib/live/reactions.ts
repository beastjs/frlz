// Live reactions on the watch page (Task 18). Pure: the bar's taps, the floats and the
// local token bucket. LiveReactionBar.btsx wires them to reactions.sendLive and
// reactions.liveTotals; src/lib/live/floats.ts draws the floats.
//
// Your own tap floats at once. Other people's taps arrive only as a change in the totals,
// so each update floats the increase minus your own taps the server has now counted
// (`reconcileTotals`). At most FLOATS_MAX float at once and the rest are dropped.
import type { LiveReactionType } from '../../../convex/lib/validators'
import { LIVE_REACTION_TYPES } from '../../../convex/reactions/liveRules'
import { errorCodeOf } from '../errors'
import { retryAfterOf } from './chat'

export type { LiveReactionType }
export type LiveTotals = Record<LiveReactionType, number>

export interface LiveReactionMeta {
  type: LiveReactionType
  emoji: string
  /** The button's accessible name. */
  label: string
}

const META: Record<LiveReactionType, Omit<LiveReactionMeta, 'type'>> = {
  love: { emoji: '❤️', label: 'Send love' },
  fire: { emoji: '🔥', label: 'Send fire' },
  clap: { emoji: '👏', label: 'Send applause' },
}

/** The bar's buttons, in order. */
export const LIVE_REACTIONS: readonly LiveReactionMeta[] = LIVE_REACTION_TYPES.map((type) => ({ type, ...META[type] }))

export function emojiOf(type: LiveReactionType): string {
  return META[type].emoji
}

export const NO_TOTALS: LiveTotals = { love: 0, fire: 0, clap: 0 }

/** Between the floats of one burst from other people (ms). */
export const OTHERS_STAGGER_MS = 70

/** Floats showing at once, at most. Your own tap may take any free place. */
export const FLOATS_MAX = 12

/** Floats from other people's taps stop here, so there is always room for yours. */
export const FLOATS_FROM_OTHERS_MAX = 9

/**
 * One totals update: what to float for other people (the increase per type, minus your
 * own taps it now includes), and which of your taps it still doesn't include.
 */
export function reconcileTotals(previous: LiveTotals, next: LiveTotals, pending: LiveTotals): { others: LiveTotals; pending: LiveTotals } {
  const others = { ...NO_TOTALS }
  const left = { ...NO_TOTALS }
  for (const type of LIVE_REACTION_TYPES) {
    const increase = Math.max(0, next[type] - previous[type])
    const yours = Math.min(increase, pending[type])
    others[type] = increase - yours
    left[type] = pending[type] - yours
  }
  return { others, pending: left }
}

/** The totals to show: the server's, plus your taps it hasn't counted yet. */
export function shownTotals(totals: LiveTotals, pending: LiveTotals): LiveTotals {
  const shown = { ...NO_TOTALS }
  for (const type of LIVE_REACTION_TYPES) shown[type] = totals[type] + pending[type]
  return shown
}

/**
 * Which floats to start, given how many are showing: your own tap (if there's room under
 * FLOATS_MAX), or other people's (up to FLOATS_FROM_OTHERS_MAX, the types taken in turn
 * so a flood of one never hides the others). The rest are dropped.
 */
export function floatsToSpawn(input: { active: number; own: LiveReactionType | null; others: LiveTotals }): LiveReactionType[] {
  if (input.own !== null) return input.active < FLOATS_MAX ? [input.own] : []
  const room = Math.max(0, FLOATS_FROM_OTHERS_MAX - input.active)
  const left = { ...input.others }
  const spawn: LiveReactionType[] = []
  while (spawn.length < room) {
    let added = false
    for (const type of LIVE_REACTION_TYPES) {
      if (left[type] <= 0 || spawn.length >= room) continue
      left[type] -= 1
      spawn.push(type)
      added = true
    }
    if (!added) break
  }
  return spawn
}

/** One float's path: how far up and sideways it goes, its turn, its length and start size. */
export interface FloatMotion {
  /** px up. */
  rise: number
  /** px sideways at the top (negative is left). */
  drift: number
  /** degrees, at the top. */
  turn: number
  /** ms. */
  duration: number
  /** It starts a little small (0.8-0.9), never from nothing. */
  startScale: number
}

/** A randomised path (`random` is Math.random, or a fixed value in tests). */
export function floatMotion(random: () => number = Math.random): FloatMotion {
  return {
    rise: Math.round(140 + random() * 60),
    drift: Math.round((random() * 2 - 1) * 28),
    turn: Math.round((random() * 2 - 1) * 16),
    duration: Math.round(1300 + random() * 400),
    startScale: 0.8 + random() * 0.1,
  }
}

/** The server's liveReaction bucket (5 a second, capacity 5), mirrored in ms of credit. */
const TOKEN_MS = 200
const CAPACITY_MS = TOKEN_MS * 5

export type TapVerdict = { ok: true } | { ok: false; retryAfter: number }

/**
 * A local copy of the server's bucket, so a sixth tap in a second is answered at once
 * (no float, no request) instead of being sent to be refused. The server stays the
 * authority: when it refuses anyway, `hold` empties this until its `retryAfter`.
 */
export function createTapBucket(): { take(now: number): TapVerdict; hold(now: number, retryAfter: number): void } {
  let credit = CAPACITY_MS
  let updatedAt: number | null = null
  const refill = (now: number) => {
    if (updatedAt !== null) credit = Math.min(CAPACITY_MS, credit + Math.max(0, now - updatedAt))
    updatedAt = now
  }
  return {
    take(now) {
      refill(now)
      if (credit >= TOKEN_MS) {
        credit -= TOKEN_MS
        return { ok: true }
      }
      return { ok: false, retryAfter: TOKEN_MS - credit }
    },
    hold(now, retryAfter) {
      refill(now)
      credit = Math.min(credit, TOKEN_MS - Math.max(0, retryAfter))
    },
  }
}

/** When the server's bucket says wait but gives no time: about one token. */
export const TAP_COOLDOWN_FALLBACK_MS = 1_000

/**
 * What a refused tap does. RATE_LIMITED: wait `retryAfter` (the bar dims for that long,
 * no toast). Anything else (the broadcast ended, access changed, offline) is silent: the
 * page follows the server on its own, and a reaction isn't worth an error.
 */
export function tapFailure(error: unknown): { kind: 'cooldown'; retryAfter: number } | { kind: 'silent' } {
  if (errorCodeOf(error) !== 'RATE_LIMITED') return { kind: 'silent' }
  return { kind: 'cooldown', retryAfter: retryAfterOf(error) ?? TAP_COOLDOWN_FALLBACK_MS }
}

/** Said once when tapping is paused (the live region), never per tap. */
export const TAP_COOLDOWN_SPOKEN = 'You’re reacting quickly. Reactions are paused for a moment.'
