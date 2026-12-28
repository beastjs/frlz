/** What a reel's "more" menu offers: deleting your own, reporting someone else's. Signed out there is no menu. */
export function reelMenu(isSelf: boolean, signedIn: boolean): 'delete' | 'report' | null {
  if (!signedIn) return null
  return isSelf ? 'delete' : 'report'
}
