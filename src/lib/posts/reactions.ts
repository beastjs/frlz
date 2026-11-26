// Reactions on screen. The server decides who reacted with what (`reactions.*`, and each
// PostView's total and `viewerReaction`); these pick what the reaction bar shows,
// including the guess shown while a press is on its way to the server.
import type { ReactionType } from '../../../convex/lib/validators'
import { countLabel } from '../graph/follow'

export type { ReactionType }

export interface ReactionMeta {
  type: ReactionType
  emoji: string
  label: string
}

/** The six reactions, in picker order. A tap on the bar is the first, Like. */
export const REACTIONS: readonly ReactionMeta[] = [
  { type: 'like', emoji: '👍', label: 'Like' },
  { type: 'love', emoji: '❤️', label: 'Love' },
  { type: 'laugh', emoji: '😂', label: 'Haha' },
  { type: 'fire', emoji: '🔥', label: 'Fire' },
  { type: 'clap', emoji: '👏', label: 'Clap' },
  { type: 'wow', emoji: '😮', label: 'Wow' },
]

export function reactionMeta(type: ReactionType): ReactionMeta {
  return REACTIONS.find((reaction) => reaction.type === type)!
}

/** What a tap on the bar does: likes, or takes your reaction (any type) off. */
export function tapReaction(current: ReactionType | null): ReactionType | null {
  return current === null ? 'like' : null
}

/**
 * The total to show: the server's, which counts the server's idea of your reaction, with
 * that swapped for the one you just chose. Switching type keeps it.
 */
export function shownReactionCount(serverCount: number, serverReaction: ReactionType | null, shown: ReactionType | null): number {
  return Math.max(0, serverCount - Number(serverReaction !== null) + Number(shown !== null))
}

/** Presses are numbered; only the newest one's answer ends the guess (or reverts it). */
export function latestPress(press: number, newest: number): boolean {
  return press === newest
}

/** The bar's button: "Like", or the reaction you gave (it is pressed then; pressing takes it off). */
export function reactionButtonLabel(current: ReactionType | null): string {
  return current === null ? 'Like' : reactionMeta(current).label
}

/** The total, for screen readers. */
export function reactionCountLabel(count: number): string {
  if (count === 0) return 'No reactions'
  return count === 1 ? '1 reaction' : `${countLabel(count)} reactions`
}

/** The reaction types a post has, most first (ties in picker order), for the post page. */
export function reactionBreakdown(byType: Record<ReactionType, number>): (ReactionMeta & { count: number })[] {
  return REACTIONS.map((reaction) => ({ ...reaction, count: byType[reaction.type] }))
    .filter((reaction) => reaction.count > 0)
    .sort((a, b) => b.count - a.count)
}
