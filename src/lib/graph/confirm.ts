// Copy for the confirm dialogs behind the profile menu's Block and Mute.

export type GraphAction = 'block' | 'mute'

export interface ConfirmCopy {
  title: string
  description: string
  confirmLabel: string
  /** `danger` paints the confirm button red: blocking ends follows and can't be undone in one step. */
  tone: 'danger' | 'primary'
  /** The success toast. */
  done: string
}

export function confirmCopy(action: GraphAction, username: string): ConfirmCopy {
  const handle = `@${username}`
  if (action === 'block') {
    return {
      title: `Block ${handle}?`,
      description:
        "You won't see each other's profiles, posts or lives, and you'll unfollow each other. They won't be told. You can unblock them in Settings.",
      confirmLabel: 'Block',
      tone: 'danger',
      done: `Blocked ${handle}`,
    }
  }
  return {
    title: `Mute ${handle}?`,
    description:
      "Their posts and activity stay out of your feeds and notifications. Follows don't change, and they won't be told.",
    confirmLabel: 'Mute',
    tone: 'primary',
    done: `Muted ${handle}`,
  }
}
