import { describe, expect, test } from 'vitest'
import { isEnteringRow } from './enteringRows'

describe('isEnteringRow', () => {
  test('nothing animates on the first render of a list', () => {
    expect(isEnteringRow(null, 'new', 'a')).toBe(false)
  })

  test('rows that were there at first stay still; later ones enter', () => {
    const initial = { scope: 'new', keys: new Set(['a', 'b']) }
    expect(isEnteringRow(initial, 'new', 'a')).toBe(false)
    expect(isEnteringRow(initial, 'new', 'c')).toBe(true)
  })

  test('a new scope (another sort) is a first render again', () => {
    const initial = { scope: 'new', keys: new Set(['a']) }
    expect(isEnteringRow(initial, 'top', 'c')).toBe(false)
  })
})
