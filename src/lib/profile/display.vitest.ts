import { describe, expect, test } from 'vitest'
import { displayUrl, initials } from './display'

describe('displayUrl', () => {
  test('drops the scheme, www and a bare trailing slash', () => {
    expect(displayUrl('https://ana.example')).toBe('ana.example')
    expect(displayUrl('https://www.ana.example/')).toBe('ana.example')
    expect(displayUrl('https://ana.example/work/')).toBe('ana.example/work/')
    expect(displayUrl('HTTPS://ana.example/work?x=1')).toBe('ana.example/work?x=1')
  })
})

describe('initials', () => {
  test('takes the first letter of up to two words', () => {
    expect(initials('Ana Lima')).toBe('AL')
    expect(initials('  ana  ')).toBe('A')
    expect(initials('Ana Maria Lima')).toBe('AM')
    expect(initials('')).toBe('')
  })
})
