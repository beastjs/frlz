// How the signed-in account is named in the UI: the profile's display name, or the
// email's name before a username is claimed.

const FALLBACK = 'Your account'

export interface AccountLike {
  user: { email?: string }
  profile: { displayName: string } | null
}

export function accountName({ user, profile }: AccountLike): string {
  if (profile !== null && profile.displayName.trim() !== '') return profile.displayName
  const local = user.email?.split('@')[0]?.trim()
  return local ? local : FALLBACK
}
