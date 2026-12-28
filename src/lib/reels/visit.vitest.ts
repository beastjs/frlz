import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Id } from '../../../convex/_generated/dataModel'
import type { PostView } from '../../../convex/posts/types'
import { forgetSignIn, noteSignIn, readVisit, saveVisit, startVisit } from './visit'

const ana = 'ana' as Id<'users'>
const ben = 'ben' as Id<'users'>
const visit = (id: string) => ({ reels: [{ postId: id } as PostView], activeId: id as Id<'posts'> })

test('Back finds the visit it left, and a later save replaces it', () => {
  expect(readVisit('e1', ana)).toBeNull()
  saveVisit('e1', ana, visit('a'))
  saveVisit('e1', ana, visit('b'))
  expect(readVisit('e1', ana)).toEqual(visit('b'))
  expect(readVisit('e2', ana)).toBeNull()
})

test('never across accounts', () => {
  saveVisit('own', ana, visit('a'))
  expect(readVisit('own', ben)).toBeNull()
  expect(readVisit('own', null)).toBeNull()
  saveVisit('out', null, visit('a'))
  expect(readVisit('out', null)).toEqual(visit('a'))
  expect(readVisit('out', ana)).toBeNull()
})

test('keeps the last five entries, counting from when each was last saved', () => {
  for (const entry of ['1', '2', '3', '4', '5']) saveVisit(entry, ana, visit(entry))
  saveVisit('1', ana, visit('1'))
  saveVisit('6', ana, visit('6'))
  expect(readVisit('2', ana)).toBeNull()
  expect(['1', '3', '4', '5', '6'].every((entry) => readVisit(entry, ana) !== null)).toBe(true)
})

describe('a reel left to sign in', () => {
  const reel = 'left' as Id<'posts'>
  const kept = new Map<string, string>()

  beforeEach(() => {
    kept.clear()
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    })
  })
  afterEach(() => vi.unstubAllGlobals())

  test('is where the next visit of someone signed in starts', () => {
    noteSignIn('/login', reel)
    expect(startVisit('back', ana)).toEqual({ visit: null, returnTo: 'left' })
  })

  test('only when they went to sign in', () => {
    noteSignIn('/p/left', reel)
    noteSignIn('/login', null)
    expect(startVisit('elsewhere', ana)).toEqual({ visit: null, returnTo: null })
  })

  test('not for someone still signed out, nor over a visit of their own', () => {
    noteSignIn('/login', reel)
    expect(startVisit('out-again', null).returnTo).toBeNull()
    saveVisit('mine', ana, visit('a'))
    expect(startVisit('mine', ana)).toEqual({ visit: visit('a'), returnTo: null })
  })

  test('once: a visit that has begun forgets it', () => {
    noteSignIn('/login', reel)
    forgetSignIn()
    expect(startVisit('later', ana).returnTo).toBeNull()
  })

  test('storage that throws, or is not there, only loses the note', () => {
    const refuse = () => {
      throw new DOMException('denied', 'SecurityError')
    }
    vi.stubGlobal('sessionStorage', { getItem: refuse, setItem: refuse, removeItem: refuse })
    noteSignIn('/login', reel)
    expect(startVisit('private', ana)).toEqual({ visit: null, returnTo: null })
    forgetSignIn()
    vi.stubGlobal('sessionStorage', undefined)
    noteSignIn('/login', reel)
    expect(startVisit('none', ana).returnTo).toBeNull()
  })
})
