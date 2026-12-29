import { describe, expect, test } from 'vitest'
import { createTabWheel, streamingView, swipedTab } from './tabs'

describe('trackpad gestures', () => {
  test('combines small deltas and ignores momentum until the gesture ends', () => {
    const turn = createTabWheel()
    expect(turn(12, 1, 0)).toBe(0)
    expect(turn(20, 0, 10)).toBe(0)
    expect(turn(19, -2, 25)).toBe(-51)
    expect(turn(110, 0, 45)).toBe(0)
    expect(turn(60, 0, 170)).toBe(0)
    expect(turn(-90, 1, 400)).toBe(90)
  })

  test('leaves vertical and diagonal scrolling alone and forgets unfinished swipes', () => {
    const turn = createTabWheel()
    expect(turn(-32, 0, 0)).toBe(0)
    expect(turn(-20, 0, 300)).toBe(0)
    expect(turn(-80, 75, 315)).toBeNull()
    expect(turn(0, 70, 330)).toBeNull()
    expect(turn(-30, 0, 345)).toBe(0)
  })
})

describe('swipedTab', () => {
  test('moves one tab in display order, even on a long swipe', () => {
    expect(swipedTab('posts', -260, 20)).toBe('media')
    expect(swipedTab('media', -48, -5)).toBe('streaming')
    expect(swipedTab('streaming', 120, 30)).toBe('media')
    expect(swipedTab('media', 80, -12)).toBe('posts')
  })

  test('stops at the first and last tabs', () => {
    expect(swipedTab('posts', 180, 0)).toBeUndefined()
    expect(swipedTab('streaming', -180, 0)).toBeUndefined()
  })

  test('ignores taps, short drags and scrolls', () => {
    expect(swipedTab('media', 0, 0)).toBeUndefined()
    expect(swipedTab('media', -35, 2)).toBeUndefined()
    expect(swipedTab('media', 60, -160)).toBeUndefined()
    expect(swipedTab('media', -100, 95)).toBeUndefined()
  })
})

describe('streamingView', () => {
  test('a stream on air shows at once, whatever the replays are doing', () => {
    for (const replays of ['loading', 'empty', 'list'] as const) expect(streamingView('on', replays)).toBe('content')
  })

  test('off air, it waits for the replays and is empty only without any', () => {
    expect(streamingView('off', 'loading')).toBe('loading')
    expect(streamingView('off', 'list')).toBe('content')
    expect(streamingView('off', 'empty')).toBe('empty')
  })

  test('nothing shows before the live answer is in, so replays never jump down', () => {
    for (const replays of ['loading', 'empty', 'list'] as const) expect(streamingView('loading', replays)).toBe('loading')
  })
})
