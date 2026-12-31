import { ConvexHttpClient } from 'convex/browser'
import { reauthenticateWithPopup } from 'firebase/auth'
import { api } from '@@/convex/_generated/api'
import { auth, googleProvider } from '@/lib/firebase'

// Send the refreshed Google identity on this action only. The shared socket may
// still have the previous ID token when Firebase reauthenticates the same UID.
export async function issuePilotToken(uid: string, current: () => boolean): Promise<string> {
  const user = auth?.currentUser
  const url = import.meta.env.PUBLIC_CONVEX_URL
  if (!url || !user || user.uid !== uid || !current()) throw Error('Sign in again.')
  const check = () => {
    if (auth?.currentUser !== user || !current()) throw Error('Session changed.')
  }
  const result = await reauthenticateWithPopup(user, googleProvider)
  check()
  if (result.user.uid !== uid) throw Error('Session changed.')
  const jwt = await user.getIdToken(true)
  check()
  const client = new ConvexHttpClient(url, {
    auth: jwt, logger: false,
    fetch: (input, init) => fetch(input, { ...init, cache: 'no-store', redirect: 'error' }),
  })
  try {
    const secret = await client.action(api.apiTokens.issue, { name: 'Local assistant', days: 7 })
    check()
    return secret
  } finally {
    client.clearAuth()
  }
}
