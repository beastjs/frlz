import { describe, expect, test } from 'vitest'
import { confirmCopy } from './confirm'

describe('confirmCopy', () => {
  test('block: a destructive confirm that names the account and the consequences', () => {
    expect(confirmCopy('block', 'ana')).toEqual({
      title: 'Block @ana?',
      description:
        "They won't be able to see your profile or posts or interact with you, and you won't see their posts. Follows between you are removed. They won't be told.",
      confirmLabel: 'Block',
      tone: 'danger',
      done: 'Blocked @ana',
    })
  })

  test('mute: a quiet confirm that says nothing else changes', () => {
    expect(confirmCopy('mute', 'ana')).toEqual({
      title: 'Mute @ana?',
      description:
        "Their posts and activity stay out of your feeds and notifications. Follows don't change, and they won't be told.",
      confirmLabel: 'Mute',
      tone: 'primary',
      done: 'Muted @ana',
    })
  })
})
