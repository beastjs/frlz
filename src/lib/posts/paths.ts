// Where posts and hashtags live. Pure, so tests and the route table can use it.
import { buildPath } from '../router'

export const POST_ROUTE = '/p/:postId'
export const HASHTAG_ROUTE = '/tag/:tag'

export function postPath(postId: string): string {
  return buildPath(POST_ROUTE, { postId })
}

export function hashtagPath(tag: string): string {
  return buildPath(HASHTAG_ROUTE, { tag })
}
