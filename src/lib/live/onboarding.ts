import type { SessionView } from '../../../convex/live/types'

// Use the same private draft on reload so onboarding can resume its connection check.
export const OBS_TEST_BROADCAST = {
  title: 'OBS connection test',
  description: 'Private encoder check from creator onboarding.',
  visibility: 'private',
} as const

export function isObsTestBroadcast(session: Pick<SessionView, 'title' | 'description' | 'visibility'>): boolean {
  return session.visibility === OBS_TEST_BROADCAST.visibility
    && session.title === OBS_TEST_BROADCAST.title
    && session.description === OBS_TEST_BROADCAST.description
}

export function obsConnectionStatus(session: Pick<SessionView, 'status' | 'encoderDropped' | 'startedAt'>): 'waiting' | 'connected' | 'disconnected' {
  switch (session.status) {
    case 'waiting':
      return 'waiting'
    case 'connecting':
      return session.encoderDropped ? 'disconnected' : 'connected'
    case 'live':
    case 'reconnecting':
      return 'connected'
    case 'ended':
      return session.startedAt === null ? 'disconnected' : 'connected'
    case 'failed':
      return 'disconnected'
  }
}
