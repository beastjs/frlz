// The Follow button's state for one account: the server's relationship, overridden by
// the press in flight so the button (and the follower count) change at once. A failed
// press puts the server's state back and says why in a toast.
import { useState } from 'octane'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import type { RelationshipState } from '../../../convex/follows/types'
import { useMutation } from '../convex/hooks'
import { toast } from '../toast'
import { afterPress, followerDelta, pressAction } from './follow'

export interface FollowTarget {
  userId: Id<'users'>
  isPrivate: boolean
}

export interface UseFollowResult {
  /** What to show: the press in flight, else the server's state (undefined while it loads). */
  state: RelationshipState | undefined
  /** Added to the server's follower count while a press is in flight. */
  followerDelta: number
  /** Runs the press for the shown state: follow, unfollow or cancel the request. */
  press: () => Promise<void>
}

export function useFollow(target: FollowTarget, serverState: RelationshipState | undefined): UseFollowResult {
  // Keyed by account, so moving to another profile drops a guess about the last one.
  const [pending, setPending] = useState<{ userId: Id<'users'>; from: RelationshipState; to: RelationshipState } | null>(null)
  const follow = useMutation(api.follows.follow)
  const unfollow = useMutation(api.follows.unfollow)
  const cancelRequest = useMutation(api.follows.cancelRequest)
  const inFlight = pending !== null && pending.userId === target.userId ? pending : null
  const state = inFlight?.to ?? serverState

  const press = async () => {
    if (inFlight !== null || state === undefined) return
    const action = pressAction(state)
    if (action === null) return
    setPending({ userId: target.userId, from: state, to: afterPress(state, target.isPrivate) })
    try {
      const args = { userId: target.userId }
      if (action === 'follow') await follow(args)
      else if (action === 'unfollow') await unfollow(args)
      else await cancelRequest(args)
    } catch (error) {
      toast.error(error)
    } finally {
      // The mutation resolves once its result is in the live queries, so the server
      // state takes over without a flicker.
      setPending(null)
    }
  }

  return { state, followerDelta: inFlight === null ? 0 : followerDelta(inFlight.from, inFlight.to), press }
}
