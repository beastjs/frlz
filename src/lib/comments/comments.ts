// Comments on screen. The server decides what each viewer sees (convex/comments.ts);
// these decide what the comment box allows, when Enter sends, where your own new
// comments go while the server catches up, and the words around it all. Pure, so it is
// typechecked and tested.
import type { CommentView } from '../../../convex/comments/types'
import { COMMENT_TEXT_MAX, commentTextProblem } from '../../../convex/comments/rules'
import { postTextLength } from '../../../convex/posts/parse'
import type { CounterLevel } from '../posts/composer'
import { countLabel } from '../graph/follow'

export { COMMENT_TEXT_MAX }

/** The post page's comment box, which the card's comment button moves to. */
export const COMMENT_BOX_ID = 'comment-box'

/** The comment box's count turns to a warning from here. */
export const COMMENT_WARN_AT = COMMENT_TEXT_MAX - 100

export interface CommentBoxSummary {
  length: number
  /** Characters left; negative when over. */
  remaining: number
  level: CounterLevel
  /** Why it can't be sent, worth saying; null while it is just empty. */
  problem: string | null
  canSend: boolean
}

/** Whether `text` can be sent now (`pending`: one is already on its way). */
export function commentBoxSummary(text: string, pending: boolean): CommentBoxSummary {
  const trimmed = text.trim()
  const length = postTextLength(trimmed)
  const problem = trimmed === '' ? null : commentTextProblem(trimmed)
  const level: CounterLevel = length > COMMENT_TEXT_MAX ? 'over' : length >= COMMENT_WARN_AT ? 'warn' : 'normal'
  return { length, remaining: COMMENT_TEXT_MAX - length, level, problem, canSend: !pending && trimmed !== '' && problem === null }
}

export interface SendKey {
  key: string
  shiftKey: boolean
  metaKey: boolean
  ctrlKey: boolean
  isComposing: boolean
  /** 229 is a key the IME handled (Safari's committing Enter arrives with isComposing false). */
  keyCode?: number
}

/**
 * Whether a key press in the comment box sends it. On a desktop (a fine pointer that
 * hovers) Enter sends and Shift+Enter is a new line; on touch, Enter is a new line and
 * the Send button sends. Cmd/Ctrl+Enter sends anywhere. Never mid-IME composition,
 * including the Enter that commits it (Safari ends the composition first, then sends that
 * keydown with keyCode 229).
 */
export function sendsOnEnter(event: SendKey, desktop: boolean): boolean {
  if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return false
  if (event.metaKey || event.ctrlKey) return true
  return desktop && !event.shiftKey
}

// Drafts live only while the page is open (a module-level map, never storage), one per
// account, post and reply target, so switching accounts never shows someone else's.
const drafts = new Map<string, string>()

export function draftKey(userId: string, postId: string, parentId: string | null): string {
  return `${userId}:${postId}:${parentId ?? ''}`
}

export function getDraft(key: string): string {
  return drafts.get(key) ?? ''
}

export function setDraft(key: string, text: string): void {
  if (text === '') drafts.delete(key)
  else drafts.set(key, text)
}

export function clearDraft(key: string): void {
  drafts.delete(key)
}

/** The like count to show: the server's, with its idea of your like swapped for the one shown. */
export function shownLikeCount(serverCount: number, serverLiked: boolean, shownLiked: boolean): number {
  return Math.max(0, serverCount - Number(serverLiked) + Number(shownLiked))
}

/** Each comment once, in order: a live "top" thread can move a comment from one page to the next. */
export function uniqueComments(rows: readonly CommentView[]): CommentView[] {
  const seen = new Set<string>()
  return rows.filter((row) => {
    if (seen.has(row.commentId)) return false
    seen.add(row.commentId)
    return true
  })
}

/**
 * A comment you sent from this page: `pending` while on its way (a stand-in view), then
 * `posted` with the server's view. `key` stays the same through both.
 */
export interface LocalComment {
  key: string
  status: 'pending' | 'posted'
  comment: CommentView
  /** The list (`settleLocal`'s scope) whose server rows have included it. */
  seenIn?: string
}

/**
 * Keeps your local comments honest against the server's loaded rows for one list
 * (`scope`, e.g. the sort): a posted one is marked seen when the server shows it, and
 * forgotten when, having been seen there, it is gone (deleted by the post's author, or
 * by you elsewhere), so a stale copy never lingers. Pending ones and ones not loaded yet
 * stay. Returns `mine` itself when nothing changed.
 */
export function settleLocal(mine: LocalComment[], server: readonly CommentView[], scope: string): LocalComment[] {
  const ids = new Set(server.map((row) => row.commentId as string))
  let changed = false
  const next: LocalComment[] = []
  for (const entry of mine) {
    if (entry.status !== 'posted') {
      next.push(entry)
      continue
    }
    const present = ids.has(entry.comment.commentId)
    if (present && entry.seenIn !== scope) {
      next.push({ ...entry, seenIn: scope })
      changed = true
    } else if (!present && entry.seenIn === scope) {
      changed = true
    } else {
      next.push(entry)
    }
  }
  return changed ? next : mine
}

export interface ThreadRow {
  key: string
  comment: CommentView
  pending: boolean
}

const serverRow = (comment: CommentView): ThreadRow => ({ key: comment.commentId, comment, pending: false })

/**
 * A post's thread as shown: the pinned comment, then the comments you sent from this
 * page (newest first, the server's live copy once it has one), then the rest of the
 * server's rows, each once. Yours stay at the top whatever the sort, so sending one never
 * makes it jump away.
 */
export function threadRows(server: readonly CommentView[], mine: readonly LocalComment[]): ThreadRow[] {
  const rows = uniqueComments(server)
  const byId = new Map(rows.map((row) => [row.commentId as string, row]))
  const own = mine.map((entry) => ({
    key: entry.key,
    comment: (entry.status === 'posted' ? byId.get(entry.comment.commentId) : undefined) ?? entry.comment,
    pending: entry.status === 'pending',
  }))
  const ownIds = new Set(own.map((row) => row.comment.commentId as string))
  const rest = rows.filter((row) => !ownIds.has(row.commentId))
  const pinned = rest[0]?.pinned ? [serverRow(rest[0])] : []
  return [...pinned, ...own, ...rest.slice(pinned.length).map(serverRow)]
}

/** A comment's replies as shown: the server's, oldest first, then yours it hasn't shown yet. */
export function replyRows(server: readonly CommentView[], mine: readonly LocalComment[]): ThreadRow[] {
  const rows = uniqueComments(server)
  const ids = new Set(rows.map((row) => row.commentId as string))
  const extra = mine
    .filter((entry) => !ids.has(entry.comment.commentId))
    .map((entry) => ({ key: entry.key, comment: entry.comment, pending: entry.status === 'pending' }))
  return [...rows.map(serverRow), ...extra]
}

/** The comment button's label, for screen readers ("Comment" when there are none). */
export function commentCountLabel(count: number): string {
  if (count === 0) return 'Comment'
  return count === 1 ? '1 comment' : `${countLabel(count)} comments`
}

export function repliesToggleLabel(count: number, open: boolean): string {
  if (open) return 'Hide replies'
  return count === 1 ? 'View 1 reply' : `View ${countLabel(count)} replies`
}

export function likeButtonLabel(liked: boolean, count: number): string {
  const action = liked ? 'Unlike comment' : 'Like comment'
  if (count === 0) return action
  return `${action}, ${count === 1 ? '1 like' : `${countLabel(count)} likes`}`
}

/** What a reply box starts with when you reply to `username`'s reply: a mention of them, unless you're typing already or it's you. */
export function replyPrefill(current: string, username: string | null, self: string): string {
  if (current !== '' || username === null || username === self) return current
  return `@${username} `
}
