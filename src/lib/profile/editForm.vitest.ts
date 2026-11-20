import { describe, expect, test } from 'vitest'
import { fieldsFrom, profileChanges, profileFormErrors, reconcileForm } from './editForm'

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

  test('refuses a website with a username or password part', () => {
    expect(profileFormErrors({ ...saved, website: 'https://google.com@evil.example' })).toHaveProperty('website')
  })
})

describe('reconcileForm', () => {
  const live = { displayName: 'Ana Lima', bio: 'Painter.', website: 'https://ana.example' }

  test('an untouched form follows the live profile', () => {
    expect(reconcileForm({ base: saved, fields: saved }, live)).toEqual({ base: live, fields: live, stale: false })
  })

  test('your own save landing is not a conflict', () => {
    const fields = { ...saved, bio: ' Sculptor. ' }
    const afterSave = { ...saved, bio: 'Sculptor.' }
    expect(reconcileForm({ base: saved, fields }, afterSave)).toEqual({ base: afterSave, fields: afterSave, stale: false })
  })

  test('a change made elsewhere while you edit keeps your edits and flags the form stale', () => {
    const fields = { ...saved, bio: 'Sculptor.' }
    expect(reconcileForm({ base: saved, fields }, live)).toEqual({ base: saved, fields, stale: true })
  })

  test('nothing changed: nothing to do', () => {
    const fields = { ...saved, bio: 'Sculptor.' }
    expect(reconcileForm({ base: saved, fields }, saved)).toEqual({ base: saved, fields, stale: false })
  })

  test('is idempotent', () => {
    const fields = { ...saved, bio: 'Sculptor.' }
    const once = reconcileForm({ base: saved, fields }, live)
    expect(reconcileForm(once, live)).toEqual(once)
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
