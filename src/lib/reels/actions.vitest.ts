import { expect, test } from 'vitest'
import { reelMenu } from './actions'

test('your own reel can be deleted, others reported, and signed out there is no menu', () => {
  expect(reelMenu(true, true)).toBe('delete')
  expect(reelMenu(false, true)).toBe('report')
  expect(reelMenu(false, false)).toBeNull()
})
