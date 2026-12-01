import { useSyncExternalStore } from 'octane'
import { createStore } from 'zustand/vanilla'
import type { ReportReason } from '../../../convex/moderation/reportRules'
import type { ModerationTargetType } from '../../../convex/moderation/types'

type ReportTarget = { type: ModerationTargetType; id: string }
const reports = createStore<{ target: ReportTarget | null }>()(() => ({ target: null }))

export const REPORT_REASONS_COPY: Record<ReportReason, string> = {
  spam: 'Spam',
  harassment: 'Harassment',
  nudity: 'Nudity',
  violence: 'Violence',
  other: 'Something else',
}

export const REPORT_TARGET_COPY: Record<ModerationTargetType, string> = {
  user: 'profile',
  post: 'post',
  comment: 'comment',
  live_session: 'broadcast',
  chat_message: 'chat message',
}

export function openReport(type: ModerationTargetType, id: string): void {
  reports.setState({ target: { type, id } })
}

export function closeReport(): void {
  reports.setState({ target: null })
}

export function useReportTarget(): ReportTarget | null {
  return useSyncExternalStore(reports.subscribe, reports.getState, reports.getInitialState).target
}
