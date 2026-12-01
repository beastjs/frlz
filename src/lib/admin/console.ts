import type { MeResult } from '@/stores/session'

export const ADMIN_PATH = '/admin'
export const ADMIN_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'reports', label: 'Reports' },
  { id: 'users', label: 'Users' },
  { id: 'live', label: 'Live' },
  { id: 'log', label: 'Moderation log' },
  { id: 'configuration', label: 'Configuration' },
] as const

type AdminTab = (typeof ADMIN_TABS)[number]['id']

export function adminTab(value: string | undefined): AdminTab {
  return ADMIN_TABS.find((tab) => tab.id === value)?.id ?? 'overview'
}

export function adminPath(tab: AdminTab): string {
  return tab === 'overview' ? ADMIN_PATH : `${ADMIN_PATH}?tab=${tab}`
}

export function isStaff(me: MeResult): boolean {
  return me?.user.status === 'active' && (me.user.role === 'moderator' || me.user.role === 'admin')
}

export function dateLabel(at: number): string {
  return new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}
