import { describe, expect, test } from 'vitest'
import { streamingView } from './tabs'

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
