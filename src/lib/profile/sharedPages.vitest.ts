import { expect, test } from 'vitest'
import { rememberSharedPages, sharedPages } from './sharedPages'

test('Back finds as many pages as were open there; anywhere else starts with one', () => {
  rememberSharedPages('profile', 2)
  rememberSharedPages('profile', 3)
  expect(sharedPages('profile')).toBe(3)
  expect(sharedPages('elsewhere')).toBe(1)
})

test('only the latest entries are kept', () => {
  for (let i = 0; i < 21; i++) rememberSharedPages(`e${i}`, 2)
  expect(sharedPages('e0')).toBe(1)
  expect(sharedPages('e1')).toBe(2)
  expect(sharedPages('e20')).toBe(2)
})
