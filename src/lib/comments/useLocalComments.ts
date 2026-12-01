// The comments you send from this page, shown at once: a stand-in while the server
// works, then the server's view (comments.create returns it). A failure takes the stand-in
// away and gives the text back to the box, with a toast saying why.
import { useRef, useState } from 'octane'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import type { CommentView } from '../../../convex/comments/types'
import type { ProfileView } from '../../../convex/profiles/types'
import { useMutation } from '../convex/hooks'
import { toast } from '../toast'
import { settleLocal, type LocalComment } from './comments'

export interface UseLocalCommentsResult {
  mine: LocalComment[]
  /** Sends `text` (already trimmed); resolves true once the server took it. */
  send: (text: string) => Promise<boolean>
  /** Forgets one of yours (you deleted it). */
  forget: (commentId: Id<'comments'>) => void
  /** Squares yours with the server's loaded rows of one list (`settleLocal`). */
  settle: (server: readonly CommentView[], scope: string) => void
}

export function useLocalComments(postId: Id<'posts'>, parentId: Id<'comments'> | null, me: ProfileView | null, newestFirst: boolean): UseLocalCommentsResult {
  const [mine, setMine] = useState<LocalComment[]>([])
  const next = useRef(0)
  const create = useMutation(api.comments.create)

  const send = async (text: string): Promise<boolean> => {
    if (me === null) return false
    const key = `local-${++next.current}`
    const standIn: CommentView = {
      commentId: key as Id<'comments'>,
      postId,
      parentId,
      author: me,
      text,
      deleted: false,
      pinned: false,
      createdAt: Date.now(),
      likes: 0,
      viewerLiked: false,
      replies: 0,
      canDelete: false,
      canPin: false,
    }
    const entry: LocalComment = { key, status: 'pending', comment: standIn }
    setMine((list) => (newestFirst ? [entry, ...list] : [...list, entry]))
    try {
      const comment = await create({ postId, text, ...(parentId === null ? {} : { parentId }) })
      setMine((list) => list.map((item) => (item.key === key ? { key, status: 'posted', comment } : item)))
      return true
    } catch (error) {
      setMine((list) => list.filter((item) => item.key !== key))
      toast.error(error)
      return false
    }
  }

  const forget = (commentId: Id<'comments'>) => setMine((list) => list.filter((item) => item.comment.commentId !== commentId))

  const settle = (server: readonly CommentView[], scope: string) => setMine((list) => settleLocal(list, server, scope))

  return { mine, send, forget, settle }
}
