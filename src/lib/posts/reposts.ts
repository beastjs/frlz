// Reposts on screen. The server decides what may be reposted (reposts.create: public
// posts on public accounts) and what a repost shows (`PostView.repostOf`); these mirror
// it for the button and pick the words.
import type { PostView } from '../../../convex/posts/types'
import { countLabel } from '../graph/follow'

export interface RepostAvailability {
  allowed: boolean
  /** Why the button is disabled, for its tooltip; null when allowed. */
  reason: string | null
}

type RepostCheck = Pick<PostView, 'visibility'> & { author: Pick<PostView['author'], 'isPrivate'> }

/** Whether the repost button works on `post`: only public posts on public accounts. */
export function repostAvailability(post: RepostCheck): RepostAvailability {
  if (post.visibility !== 'public' || post.author.isPrivate) return { allowed: false, reason: 'Only public posts can be reposted' }
  return { allowed: true, reason: null }
}

/**
 * The post every action on a card acts on: a repost's original (null when it is
 * unavailable), else the post itself.
 */
export function actionTarget(post: PostView): PostView | null {
  return post.repostOf === undefined ? post : post.repostOf
}

/** The count to show: the server's, with its idea of your repost swapped for the one shown. */
export function shownRepostCount(serverCount: number, serverReposted: boolean, shownReposted: boolean): number {
  return Math.max(0, serverCount - Number(serverReposted) + Number(shownReposted))
}

/** The line above a repost. */
export function repostLabel(displayName: string, isSelf: boolean): string {
  return `${isSelf ? 'You' : displayName} reposted`
}

export function repostButtonLabel(reposted: boolean, count: number): string {
  const action = reposted ? 'Undo repost' : 'Repost'
  if (count === 0) return action
  return `${action}, ${count === 1 ? '1 repost' : `${countLabel(count)} reposts`}`
}
