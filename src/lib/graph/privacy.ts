// Private accounts on screen. The server decides what anyone may see
// (convex/lib/visibility.ts); this only picks what the profile page shows.
import type { ProfileView } from '../../../convex/profiles/types'

/**
 * True when the profile page shows "This account is private" in place of the
 * account's posts, lives and replays. Nobody follows anyone yet; Task 7 lets followers
 * through (from `follows.relationship`).
 */
export function profileContentHidden(profile: Pick<ProfileView, 'isPrivate' | 'isSelf'>): boolean {
  return profile.isPrivate && !profile.isSelf
}

/** The toast after the private-account switch saves. */
export function privacyToast(isPrivate: boolean): { title: string; description: string } {
  return isPrivate
    ? { title: 'Your account is private', description: 'Only your followers can see your posts and lives.' }
    : { title: 'Your account is public', description: 'Anyone can see your posts and lives.' }
}
