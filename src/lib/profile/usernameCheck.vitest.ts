import { describe, expect, test } from 'vitest'
import { availabilityArgs, usernameCheck } from './usernameCheck'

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
