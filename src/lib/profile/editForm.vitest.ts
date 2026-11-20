import { describe, expect, test } from 'vitest'
import { fieldsFrom, profileChanges, profileFormErrors } from './editForm'

const saved = { displayName: 'Ana', bio: 'Painter.', website: 'https://ana.example' }

describe('fieldsFrom', () => {
  test('fills missing bio and website with empty strings', () => {
    expect(fieldsFrom({ displayName: 'Ana' })).toEqual({ displayName: 'Ana', bio: '', website: '' })
    expect(fieldsFrom(saved)).toEqual(saved)
  })
})

describe('profileFormErrors', () => {
  test('is empty for valid fields', () => {
    expect(profileFormErrors(saved)).toEqual({})
    expect(profileFormErrors({ displayName: ' Ana ', bio: '', website: '' })).toEqual({})
  })

  test('explains each invalid field', () => {
    const errors = profileFormErrors({ displayName: '  ', bio: 'x'.repeat(161), website: 'http://ana.example' })
    expect(Object.keys(errors).sort()).toEqual(['bio', 'displayName', 'website'])
  })
})

describe('profileChanges', () => {
  test('sends only fields that changed, trimmed', () => {
    expect(profileChanges(saved, saved)).toEqual({})
    expect(profileChanges(saved, { ...saved, displayName: ' Ana ' })).toEqual({})
    expect(profileChanges(saved, { ...saved, bio: ' New bio ' })).toEqual({ bio: 'New bio' })
    expect(profileChanges(saved, { ...saved, website: '' })).toEqual({ website: '' })
  })
})
