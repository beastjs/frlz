import { describe, expect, test, vi } from 'vitest'
import { isMissingCode, recoverRelease, type ReleasePage } from './staleRelease'

const OLD = ['https://sc.test/static/js/s.1.js', 'https://sc.test/static/js/index.1.js']
const NEW = ['https://sc.test/static/js/s.1.js', 'https://sc.test/static/js/index.2.js']

/** A tab running OLD while the site serves `latest`. `tried` outlives a reload, as sessionStorage does. */
function tab(over: Partial<ReleasePage> = {}) {
  let tried: string | null = null
  const reload = vi.fn()
  const page: ReleasePage = {
    running: () => OLD,
    latest: async () => NEW,
    tried: () => tried,
    remember: (release) => {
      tried = release
      return true
    },
    unsaved: () => false,
    reload,
    ...over,
  }
  return { page, reload, recover: (signal = new AbortController().signal) => recoverRelease(page, signal) }
}

describe('recoverRelease', () => {
  test('reloads onto a newer release', async () => {
    const { recover, reload } = tab()
    expect(await recover()).toBe('reload')
    expect(reload).toHaveBeenCalledTimes(1)
  })

  test('reloads once for each release, never in a loop', async () => {
    let latest = NEW
    const { recover, reload } = tab({ latest: async () => latest })
    await recover()
    expect(await recover()).toBe('ask')
    expect(reload).toHaveBeenCalledTimes(1)
    latest = ['https://sc.test/static/js/index.3.js']
    expect(await recover()).toBe('reload')
    expect(reload).toHaveBeenCalledTimes(2)
  })

  test("the same release is an ordinary failure, and so is a site that can't be reached", async () => {
    for (const latest of [OLD, [], null]) {
      const { recover, reload } = tab({ latest: async () => latest })
      expect(await recover()).toBe('failed')
      expect(reload).not.toHaveBeenCalled()
    }
  })

  test('asks before losing something unsent', async () => {
    const { recover, reload } = tab({ unsaved: () => true })
    expect(await recover()).toBe('unsaved')
    expect(reload).not.toHaveBeenCalled()
  })

  test('asks when it could not remember having reloaded', async () => {
    const { recover, reload } = tab({ remember: () => false })
    expect(await recover()).toBe('ask')
    expect(reload).not.toHaveBeenCalled()
  })

  test('does nothing once the person has gone to another page', async () => {
    const left = new AbortController()
    const { page, recover, reload } = tab({ latest: async () => (left.abort(), NEW) })
    expect(await recover(left.signal)).toBe('failed')
    expect(reload).not.toHaveBeenCalled()
    expect(page.tried()).toBeNull()
  })
})

test('only code that failed to load counts as missing', () => {
  expect(isMissingCode(Object.assign(new Error('Loading chunk 7 failed.'), { name: 'ChunkLoadError' }))).toBe(true)
  expect(isMissingCode(new Error('Server Error'))).toBe(false)
  expect(isMissingCode(undefined)).toBe(false)
})
