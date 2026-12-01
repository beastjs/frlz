import { describe, expect, test } from 'vitest'
import {
  REACTIONS,
  latestPress,
  reactionButtonLabel,
  reactionBreakdown,
  reactionCountLabel,
  reactionMeta,
  shownReactionCount,
  tapReaction,
} from './reactions'

describe('REACTIONS', () => {
  test('the six reactions, Like first', () => {
    expect(REACTIONS.map((r) => r.type)).toEqual(['like', 'love', 'laugh', 'fire', 'clap', 'wow'])
    expect(reactionMeta('fire')).toMatchObject({ emoji: '🔥', label: 'Fire' })
  })
})

describe('tapReaction', () => {
  test('a tap likes, and a tap on any reaction takes it off', () => {
    expect(tapReaction(null)).toBe('like')
    expect(tapReaction('like')).toBeNull()
    expect(tapReaction('fire')).toBeNull()
  })
})

describe('shownReactionCount', () => {
  test('the server count, moved by the press in flight', () => {
    expect(shownReactionCount(4, null, 'like')).toBe(5)
    expect(shownReactionCount(5, 'like', null)).toBe(4)
    // Switching type keeps the total.
    expect(shownReactionCount(5, 'like', 'fire')).toBe(5)
    expect(shownReactionCount(5, 'like', 'like')).toBe(5)
  })

  test('never below zero', () => {
    expect(shownReactionCount(0, 'like', null)).toBe(0)
  })
})

describe('latestPress', () => {
  test('only the newest press reconciles', () => {
    expect(latestPress(3, 3)).toBe(true)
    expect(latestPress(2, 3)).toBe(false)
  })
})

describe('labels', () => {
  test('the button says what you reacted with', () => {
    expect(reactionButtonLabel(null)).toBe('Like')
    expect(reactionButtonLabel('love')).toBe('Love')
  })

  test('the count for screen readers', () => {
    expect(reactionCountLabel(0)).toBe('No reactions')
    expect(reactionCountLabel(1)).toBe('1 reaction')
    expect(reactionCountLabel(12_400)).toBe('12.4K reactions')
  })
})

describe('reactionBreakdown', () => {
  test('the types in use, most first, ties in picker order', () => {
    expect(reactionBreakdown({ like: 1, love: 3, laugh: 0, fire: 1, clap: 0, wow: 0 }).map((r) => [r.type, r.count])).toEqual([
      ['love', 3],
      ['like', 1],
      ['fire', 1],
    ])
    expect(reactionBreakdown({ like: 0, love: 0, laugh: 0, fire: 0, clap: 0, wow: 0 })).toEqual([])
  })
})
