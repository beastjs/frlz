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
        "They won't be able to see your profile or posts or interact with you, and you won't see their posts. Follows between you are removed. They won't be told.",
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
