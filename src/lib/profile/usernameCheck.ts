// The onboarding username field's live status, derived from what is typed, the value
// once typing pauses (debounced), and the server's `profiles.isUsernameAvailable` answer.
import { usernameKey, validateUsername } from '../../../convex/profiles/username'

export type UsernameCheck =
  | { kind: 'idle' }
  | { kind: 'invalid'; message: string }
  | { kind: 'checking' }
  | { kind: 'available' }
  | { kind: 'taken' }

/**
 * @param input what is in the field now
 * @param settled `input` after typing pauses
 * @param available the server's answer for `settled` (undefined while it is on its way)
 * @param refused a name claimUsername just rejected as taken (someone got there first)
 */
export function usernameCheck(input: string, settled: string, available: boolean | undefined, refused?: string): UsernameCheck {
  const name = input.trim()
  if (name === '') return { kind: 'idle' }
  const problem = validateUsername(name)
  if (name !== settled.trim()) return problem === null ? { kind: 'checking' } : { kind: 'idle' }
  if (problem !== null) return { kind: 'invalid', message: problem }
  if (refused !== undefined && usernameKey(refused) === usernameKey(name)) return { kind: 'taken' }
  if (available === undefined) return { kind: 'checking' }
  return available ? { kind: 'available' } : { kind: 'taken' }
}

/** Query args for `profiles.isUsernameAvailable`: only valid names reach the server. */
export function availabilityArgs(settled: string): { username: string } | 'skip' {
  const username = settled.trim()
  return validateUsername(username) === null ? { username } : 'skip'
}
