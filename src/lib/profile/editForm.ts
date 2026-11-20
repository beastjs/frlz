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

const KEYS = ['displayName', 'bio', 'website'] as const

/**
 * The edit form against the live profile. `base` is the profile the form last agreed
 * with; `fields` is what is typed. `stale` means the profile changed elsewhere while
 * you had unsaved edits.
 */
export interface FormSync {
  base: ProfileFields
  fields: ProfileFields
  stale: boolean
}

/**
 * Brings the form up to date with `live` without losing your edits:
 * - a field that now reads exactly what you typed (your own save landing) is settled;
 * - with nothing left unsaved, the form follows `live`, replacing only fields whose
 *   live value changed (what you are typing, spaces included, is never rewritten);
 * - otherwise your edits stay, `base` stays, and the form is flagged stale.
 * Pure and idempotent, so the page derives it on every render.
 */
export function reconcileForm(form: { base: ProfileFields; fields: ProfileFields }, live: ProfileFields): FormSync {
  const base = { ...form.base }
  for (const key of KEYS) {
    if (live[key] !== base[key] && live[key] === form.fields[key].trim()) base[key] = live[key]
  }
  const dirty = Object.keys(profileChanges(base, form.fields)).length > 0
  if (!dirty) {
    const fields = { ...form.fields }
    for (const key of KEYS) {
      if (live[key] !== base[key]) fields[key] = live[key]
    }
    return { base: live, fields, stale: false }
  }
  return { base, fields: form.fields, stale: KEYS.some((key) => live[key] !== base[key]) }
}

/**
 * The form once `changes` (what Save sent) are stored: they become the base. What is
 * in the fields now, including anything typed while the save was in flight, stays.
 */
export function afterSave(
  form: { base: ProfileFields; fields: ProfileFields },
  live: ProfileFields,
  changes: Partial<ProfileFields>,
): { base: ProfileFields; fields: ProfileFields } {
  const next = reconcileForm(form, live)
  return { base: { ...next.base, ...changes }, fields: next.fields }
}

/** The trimmed fields that differ from `saved` (an empty string clears a field). */
export function profileChanges(saved: ProfileFields, current: ProfileFields): Partial<ProfileFields> {
  const changes: Partial<ProfileFields> = {}
  for (const key of KEYS) {
    const next = current[key].trim()
    if (next !== saved[key].trim()) changes[key] = next
  }
  return changes
}
