// Finishing a Google redirect sign-in (in-app browsers that block popups). The
// generated `consumeRedirectResult()` (src/lib/firebase/auth.ts, do not edit) swallows
// every failure and resolves null, so session.ts calls Firebase's `getRedirectResult`
// through this instead and the user hears why sign-in failed.
import { authErrorMessage } from './firebaseErrors'

/** Runs `getResult`; a failure becomes one friendly message (none when the user just cancelled). */
export async function finishRedirectSignIn(
  getResult: () => Promise<unknown>,
  report: (message: string) => void,
): Promise<void> {
  try {
    await getResult()
  } catch (error) {
    const message = authErrorMessage(error)
    if (message !== null) report(message)
  }
}
