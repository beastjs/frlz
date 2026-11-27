// Counts this tab as watching a broadcast while `enabled` (the watch page, with access,
// before the broadcast is over, and not its creator): createHeartbeat (heartbeat.ts) runs
// live.heartbeat on mount, every 10 s and when the tab becomes visible again, and
// live.leave on unmount and on `pagehide` (best effort). A page restored from the
// back/forward cache starts again. Signing in or out restarts it, as the server then
// counts this tab as someone else. A background tab the browser throttles may miss beats,
// drop out of the count for a while and rejoin when it beats again (accepted).
import { useEffect } from 'octane'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { useMutation } from '../convex/hooks'
import { createHeartbeat, tabToken } from './heartbeat'

export function useViewerHeartbeat(sessionId: Id<'live_stream_sessions'>, enabled: boolean, viewer: string | null): void {
  const beat = useMutation(api.live.heartbeat)
  const leave = useMutation(api.live.leave)

  useEffect(() => {
    if (!enabled || typeof document === 'undefined') return
    const sessionToken = tabToken()
    const loop = createHeartbeat({
      beat: () => beat({ sessionId, sessionToken }),
      leave: () => leave({ sessionId, sessionToken }),
    })
    const onVisibility = () => {
      if (document.visibilityState === 'visible') loop.visible()
    }
    const onPageHide = () => loop.stop()
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) loop.start()
    }
    loop.start()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('pageshow', onPageShow)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', onPageHide)
      window.removeEventListener('pageshow', onPageShow)
      loop.stop()
    }
  }, [sessionId, enabled, viewer])
}
