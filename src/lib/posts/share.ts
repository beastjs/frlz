// Sharing a post outside the app: its link, where it can go, and who will be able to open it.
// A public post's link shows a generated card (convex/posts/share.ts); any other post's shows
// the standard Super Crush card and says nothing about the post.
import type { PostView } from '../../../convex/posts/types'
import type { IconName } from '../icons/icons'
import { postPath } from './paths'

export interface ShareTarget {
  name: string
  icon: IconName
  href: string
}

type ShareCheck = Pick<PostView, 'visibility'> & { author: Pick<PostView['author'], 'isPrivate' | 'isSelf' | 'username'> }

export function shareUrl(origin: string, postId: string): string {
  return new URL(postPath(postId), origin).href
}

export function shareTargets(url: string): ShareTarget[] {
  const link = encodeURIComponent(url)
  return [
    { name: 'X', icon: 'x-logo', href: `https://x.com/intent/post?url=${link}` },
    { name: 'Facebook', icon: 'facebook', href: `https://www.facebook.com/sharer/sharer.php?u=${link}` },
  ]
}

/** Who the link works for, when that isn't everyone (null when it is). */
export function shareAccessNote(post: ShareCheck): string | null {
  const { isPrivate, isSelf, username } = post.author
  if (post.visibility === 'private') return `Only ${isSelf ? 'you' : `@${username}`} can open this link.`
  if (post.visibility === 'followers' || isPrivate) return `Only ${isSelf ? 'your' : `@${username}'s`} followers can open this link.`
  return null
}

/** A touch device with a system share sheet. Desktop browsers may have one too, but the menu is quicker there. */
export function hasShareSheet(): boolean {
  return typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches
}
