// Private accounts on screen. The server decides what anyone may see
// (convex/lib/visibility.ts, sent as `follows.relationship`'s `canViewContent`).

/** The toast after the private-account switch saves. */
export function privacyToast(isPrivate: boolean): { title: string; description: string } {
  return isPrivate
    ? { title: 'Your account is private', description: 'Only your followers can see your posts and lives.' }
    : { title: 'Your account is public', description: 'Anyone can see your posts and lives.' }
}
