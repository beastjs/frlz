import { buildPath } from '@/lib/router'

export const CREATOR_SUBSCRIPTIONS_PATH = '/creator/subscriptions'
export const SUBSCRIPTIONS_PATH = '/settings/subscriptions'
export const MEMBERSHIP_ROUTE = '/u/:username/membership'

export function membershipPath(username: string): string {
  return buildPath(MEMBERSHIP_ROUTE, { username })
}
