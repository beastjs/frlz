import { describe, expect, test } from 'vitest'
import { adjacentTab } from './historySwipe'
const tabs = ['bookmarks', 'likes'] as const

describe('History swipe', () => {
  test('deliberate horizontal gestures move between adjacent tabs and do not wrap', () => {
    expect(adjacentTab(tabs, 'bookmarks', -75, 8)).toBe('likes')
    expect(adjacentTab(tabs, 'likes', 75, -8)).toBe('bookmarks')
    expect(adjacentTab(tabs, 'bookmarks', 75, 0)).toBeUndefined()
    expect(adjacentTab(tabs, 'likes', -75, 0)).toBeUndefined()
  })
  test('short and vertical gestures do not switch tabs', () => {
    expect(adjacentTab(tabs, 'bookmarks', -25, 0)).toBeUndefined()
    expect(adjacentTab(tabs, 'bookmarks', -80, 75)).toBeUndefined()
    expect(adjacentTab(tabs, 'bookmarks', -50, 150)).toBeUndefined()
  })
})
