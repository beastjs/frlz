import { afterEach, expect, test, vi } from 'vitest'
import { watchInView } from './inView'

afterEach(() => vi.unstubAllGlobals())

test('reports coming near and going away again, the latest when both arrive together, until stopped', () => {
  let report = (_entries: { isIntersecting: boolean }[]) => {}
  const observer = { observe: vi.fn(), disconnect: vi.fn() }
  const options = vi.fn()
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: typeof report, opts: unknown) {
      report = callback
      options(opts)
      return observer
    }
  })
  const seen: boolean[] = []
  const element = {} as Element
  const stop = watchInView(element, '600px 0px', (inView) => seen.push(inView))
  expect(options).toHaveBeenCalledWith({ rootMargin: '600px 0px' })
  expect(observer.observe).toHaveBeenCalledWith(element)
  report([{ isIntersecting: true }])
  report([{ isIntersecting: false }])
  report([{ isIntersecting: true }, { isIntersecting: false }])
  expect(seen).toEqual([true, false, false])
  expect(observer.disconnect).not.toHaveBeenCalled()
  stop()
  expect(observer.disconnect).toHaveBeenCalledTimes(1)
})

test('a browser without the observer loads everything', () => {
  vi.stubGlobal('IntersectionObserver', undefined)
  const seen: boolean[] = []
  watchInView({} as Element, '0px', (inView) => seen.push(inView))()
  expect(seen).toEqual([true])
})
