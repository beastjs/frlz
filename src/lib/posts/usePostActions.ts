// The reaction bar's state for one post: the server's (the PostView), overridden by the
// press in flight so the bar answers a tap at once. Presses can follow each other before
// the first is answered; they reach the server in order (one client's mutations run in
// order), and the newest press's answer ends the guess. A failure puts the server's state
// back and says why in a toast.
import { useRef, useState } from 'octane'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { useMutation } from '../convex/hooks'
import { toast } from '../toast'
import { latestPress, shownReactionCount, type ReactionType } from './reactions'
import { shownRepostCount } from './reposts'

interface Guess<T> {
  postId: string
  value: T
  press: number
}

/**
 * A value shown at once while its mutation is on the way, keyed by the thing it is about
 * (a post, a comment): a guess for another key is ignored.
 */
export function useGuess<T>(postId: string) {
  const [guess, setGuess] = useState<Guess<T> | null>(null)
  const presses = useRef(0)
  const current = guess !== null && guess.postId === postId ? guess : null

  const run = async (value: T, send: () => Promise<unknown>) => {
    const press = ++presses.current
    setGuess({ postId, value, press })
    try {
      await send()
    } catch (error) {
      toast.error(error)
    } finally {
      // The mutation resolves once its result is in the live queries, so the server's
      // state takes over without a flicker.
      if (latestPress(press, presses.current)) setGuess(null)
    }
  }

  return { guess: current, run }
}

export interface PostReactionTarget {
  postId: Id<'posts'>
  counts: { reactions: number; reposts: number }
  viewerReaction?: ReactionType
  bookmarked: boolean
  viewerReposted: boolean
}

export interface UseReactionResult {
  /** Your reaction as shown (the press in flight, else the server's). */
  reaction: ReactionType | null
  /** The total as shown. */
  count: number
  /** Reacts with `type`, or takes your reaction off (null). The same as shown changes nothing. */
  choose: (type: ReactionType | null) => void
}

export function useReaction(post: PostReactionTarget): UseReactionResult {
  const { guess, run } = useGuess<ReactionType | null>(post.postId)
  const setReaction = useMutation(api.reactions.set)
  const clearReaction = useMutation(api.reactions.clear)
  const server = post.viewerReaction ?? null
  const reaction = guess === null ? server : guess.value

  const choose = (type: ReactionType | null) => {
    if (type === reaction) return
    const postId = post.postId
    void run(type, () => (type === null ? clearReaction({ postId }) : setReaction({ postId, type })))
  }

  return { reaction, count: shownReactionCount(post.counts.reactions, server, reaction), choose }
}

export interface UseBookmarkResult {
  bookmarked: boolean
  toggle: () => void
}

export function useBookmark(post: PostReactionTarget): UseBookmarkResult {
  const { guess, run } = useGuess<boolean>(post.postId)
  const add = useMutation(api.bookmarks.add)
  const remove = useMutation(api.bookmarks.remove)
  const bookmarked = guess === null ? post.bookmarked : guess.value

  const toggle = () => {
    const next = !bookmarked
    const postId = post.postId
    void run(next, () => (next ? add({ postId }) : remove({ postId })))
  }

  return { bookmarked, toggle }
}

export interface UseRepostResult {
  reposted: boolean
  count: number
  toggle: () => void
}

/** Repost, and undo it: shown at once, put back with a toast if the server says no. */
export function useRepost(post: PostReactionTarget): UseRepostResult {
  const { guess, run } = useGuess<boolean>(post.postId)
  const create = useMutation(api.reposts.create)
  const remove = useMutation(api.reposts.remove)
  const reposted = guess === null ? post.viewerReposted : guess.value

  const toggle = () => {
    const next = !reposted
    const postId = post.postId
    void run(next, () => (next ? create({ postId }) : remove({ postId })))
  }

  return { reposted, count: shownRepostCount(post.counts.reposts, post.viewerReposted, reposted), toggle }
}
