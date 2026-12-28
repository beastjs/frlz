// A stable identity for viewer-dependent data. Going through loading/sign-out must
// invalidate even a quick sign-out and back into the same account between renders.
import { createStore, type StoreApi } from 'zustand/vanilla'
import type { Id } from '../../convex/_generated/dataModel'
import { isSignedIn } from '../lib/auth/guard'
import type { SessionState } from './sessionCore'

export interface Viewer {
  generation: number
  userId: Id<'users'> | null
}

export function followViewer(session: StoreApi<SessionState>) {
  let generation = 0
  const viewer = createStore<Viewer | null>()(() => null)
  const update = ({ status, uid, me }: SessionState) => {
    const signedOut = status === 'signedOut' && uid === null && me === null
    const verified = isSignedIn(status) && uid !== null && me?.user.firebaseUid === uid
    if (!signedOut && !verified) {
      viewer.setState(null, true)
      return
    }
    const userId = me?.user._id ?? null
    if (viewer.getState()?.userId !== userId) viewer.setState({ userId, generation: ++generation }, true)
  }
  update(session.getState())
  session.subscribe(update)
  return viewer
}
