import { describe, expect, test } from 'vitest'
import { QueryWatch } from './watch'

function fakeQuery() {
  const subs: { onResult: (v: string | null) => void; onError: (e: Error) => void; stopped: boolean }[] = []
  const start = (onResult: (v: string | null) => void, onError: (e: Error) => void) => {
    const sub = { onResult, onError, stopped: false }
    subs.push(sub)
    return () => {
      sub.stopped = true
    }
  }
  return { subs, start }
}

describe('QueryWatch', () => {
  test('is undefined until the first result, then follows updates', () => {
    const fake = fakeQuery()
    const watch = new QueryWatch(fake.start)
    let calls = 0
    watch.subscribe(() => calls++)
    expect(watch.getSnapshot().value).toBeUndefined()
    fake.subs[0].onResult(null)
    expect(watch.getSnapshot().value).toBeNull()
    fake.subs[0].onResult('a')
    expect(watch.getSnapshot().value).toBe('a')
    expect(calls).toBe(2)
  })

  test('starts with a cached value when one is known', () => {
    const fake = fakeQuery()
    const watch = new QueryWatch(fake.start, 'cached')
    expect(watch.getSnapshot().value).toBe('cached')
  })

  test('shares one backend subscription between listeners and stops after the last leaves', () => {
    const fake = fakeQuery()
    const watch = new QueryWatch(fake.start)
    const a = watch.subscribe(() => {})
    const b = watch.subscribe(() => {})
    expect(fake.subs).toHaveLength(1)
    a()
    expect(fake.subs[0].stopped).toBe(false)
    b()
    expect(fake.subs[0].stopped).toBe(true)
  })

  test('keeps the snapshot identity until a new result arrives', () => {
    const fake = fakeQuery()
    const watch = new QueryWatch(fake.start)
    watch.subscribe(() => {})
    fake.subs[0].onResult('a')
    expect(watch.getSnapshot()).toBe(watch.getSnapshot())
  })

  test('exposes an error', () => {
    const fake = fakeQuery()
    const watch = new QueryWatch(fake.start)
    watch.subscribe(() => {})
    const error = new Error('nope')
    fake.subs[0].onError(error)
    expect(watch.getSnapshot().error).toBe(error)
  })
})
