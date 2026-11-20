import { describe, expect, test } from 'vitest'
import { availabilityArgs, onboardingProblemField, usernameCheck } from './usernameCheck'

describe('usernameCheck', () => {
  test('says nothing for an empty field', () => {
    expect(usernameCheck('', '', undefined)).toEqual({ kind: 'idle' })
    expect(usernameCheck('  ', '  ', undefined)).toEqual({ kind: 'idle' })
  })

  test('shows checking while you type a valid name', () => {
    expect(usernameCheck('ana_l', 'ana', true)).toEqual({ kind: 'checking' })
  })

  test('waits for a pause before explaining an invalid name', () => {
    expect(usernameCheck('an', 'a', undefined)).toEqual({ kind: 'idle' })
    expect(usernameCheck('an', 'an', undefined)).toEqual({ kind: 'invalid', message: expect.any(String) })
    expect(usernameCheck('admin', 'admin', undefined)).toEqual({ kind: 'invalid', message: expect.any(String) })
  })

  test('reports the server answer for the settled name', () => {
    expect(usernameCheck('ana', 'ana', undefined)).toEqual({ kind: 'checking' })
    expect(usernameCheck('ana', 'ana', true)).toEqual({ kind: 'available' })
    expect(usernameCheck('ana', 'ana', false)).toEqual({ kind: 'taken' })
  })

  test("a failed check says so instead of guessing", () => {
    expect(usernameCheck('ana', 'ana', 'error')).toEqual({ kind: 'unchecked' })
  })

  test('look-alike letters are refused as typed', () => {
    expect(usernameCheck('\u212Aate', '\u212Aate', undefined)).toEqual({ kind: 'invalid', message: expect.any(String) })
  })

  test('a name the server already refused stays taken', () => {
    expect(usernameCheck('ana', 'ana', true, 'ana')).toEqual({ kind: 'taken' })
    expect(usernameCheck('Ana', 'Ana', true, 'ana')).toEqual({ kind: 'taken' })
  })
})

describe('availabilityArgs', () => {
  test('asks the server only about valid names', () => {
    expect(availabilityArgs('ana')).toEqual({ username: 'ana' })
    expect(availabilityArgs(' ana ')).toEqual({ username: 'ana' })
    expect(availabilityArgs('an')).toBe('skip')
    expect(availabilityArgs('admin')).toBe('skip')
  })
})

describe('onboardingProblemField', () => {
  test('points at the username first, then the display name', () => {
    expect(onboardingProblemField({ kind: 'taken' }, 'Enter a display name.')).toBe('username')
    expect(onboardingProblemField({ kind: 'checking' }, null)).toBe('username')
    expect(onboardingProblemField({ kind: 'available' }, 'Enter a display name.')).toBe('displayName')
    expect(onboardingProblemField({ kind: 'available' }, null)).toBeNull()
  })

  test("lets you continue when availability couldn't be checked (the server decides)", () => {
    expect(onboardingProblemField({ kind: 'unchecked' }, null)).toBeNull()
  })
})
