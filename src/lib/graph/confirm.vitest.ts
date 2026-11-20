import { describe, expect, test } from 'vitest'
import { confirmCopy } from './confirm'

describe('confirmCopy', () => {
  test('block: a destructive confirm that names the account and the consequences', () => {
    expect(confirmCopy('block', 'ana')).toEqual({
      title: 'Block @ana?',
      description:
        "You won't see each other's profiles, posts or lives, and you'll unfollow each other. They won't be told. You can unblock them in Settings.",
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
