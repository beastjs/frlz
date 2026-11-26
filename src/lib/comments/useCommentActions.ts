// A comment's like, answered at once (the same guess as the reaction bar's): the press
// shows straight away, the newest press's answer ends the guess, and a failure puts the
// server's state back with a toast.
import { api } from '../../../convex/_generated/api'
import type { CommentView } from '../../../convex/comments/types'
import { useMutation } from '../convex/hooks'
import { useGuess } from '../posts/usePostActions'
import { shownLikeCount } from './comments'

export interface UseCommentLikeResult {
  liked: boolean
  count: number
  toggle: () => void
}

export function useCommentLike(comment: Pick<CommentView, 'commentId' | 'likes' | 'viewerLiked'>): UseCommentLikeResult {
  const { guess, run } = useGuess<boolean>(comment.commentId)
  const like = useMutation(api.comments.like)
  const unlike = useMutation(api.comments.unlike)
  const liked = guess === null ? comment.viewerLiked : guess.value

  const toggle = () => {
    const next = !liked
    const commentId = comment.commentId
    void run(next, () => (next ? like({ commentId }) : unlike({ commentId })))
  }

  return { liked, count: shownLikeCount(comment.likes, comment.viewerLiked, liked), toggle }
}
