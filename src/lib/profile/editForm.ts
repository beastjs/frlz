// The /settings/profile form: its fields, their errors, and what to send to users.updateMe.
import { validateBio, validateDisplayName, validateWebsite } from '../../../convex/profiles/fields'

export interface ProfileFields {
  displayName: string
  bio: string
  website: string
}

export type ProfileFieldErrors = Partial<Record<keyof ProfileFields, string>>

export function fieldsFrom(profile: { displayName: string; bio?: string; website?: string }): ProfileFields {
  return { displayName: profile.displayName, bio: profile.bio ?? '', website: profile.website ?? '' }
}

/** The same rules the server applies, so most mistakes show before saving. */
export function profileFormErrors(fields: ProfileFields): ProfileFieldErrors {
  const errors: ProfileFieldErrors = {}
  const displayName = validateDisplayName(fields.displayName.trim())
  if (displayName !== null) errors.displayName = displayName
  const bio = validateBio(fields.bio.trim())
  if (bio !== null) errors.bio = bio
  const website = validateWebsite(fields.website.trim())
  if (website !== null) errors.website = website
  return errors
}

/** The trimmed fields that differ from `saved` (an empty string clears a field). */
export function profileChanges(saved: ProfileFields, current: ProfileFields): Partial<ProfileFields> {
  const changes: Partial<ProfileFields> = {}
  for (const key of ['displayName', 'bio', 'website'] as const) {
    const next = current[key].trim()
    if (next !== saved[key].trim()) changes[key] = next
  }
  return changes
}
