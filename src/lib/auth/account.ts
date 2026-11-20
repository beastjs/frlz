// How the signed-in account is named in the UI until profiles (Task 4) add display names.

const FALLBACK = 'Your account'

export function accountName(user: { email?: string }): string {
  const local = user.email?.split('@')[0]?.trim()
  return local ? local : FALLBACK
}
