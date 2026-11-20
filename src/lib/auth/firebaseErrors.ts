// Friendly copy for Firebase Auth errors on the sign-in and sign-up forms.

const GENERIC = "We couldn't sign you in. Please try again."
// One message for every bad-credential code, so the form does not reveal which emails have accounts.
const BAD_CREDENTIALS = "That email or password isn't right."

const MESSAGES: Record<string, string | null> = {
  'auth/invalid-credential': BAD_CREDENTIALS,
  'auth/wrong-password': BAD_CREDENTIALS,
  'auth/user-not-found': BAD_CREDENTIALS,
  'auth/invalid-login-credentials': BAD_CREDENTIALS,
  'auth/invalid-email': 'Enter a valid email address.',
  'auth/missing-password': 'Enter your password.',
  'auth/email-already-in-use': 'An account already uses that email. Sign in instead.',
  'auth/weak-password': 'Choose a stronger password (at least 8 characters).',
  'auth/too-many-requests': 'Too many attempts. Wait a moment and try again.',
  'auth/network-request-failed': "You're offline. Check your connection and try again.",
  'auth/popup-blocked': 'Your browser blocked the Google window. Allow pop-ups and try again.',
  'auth/user-disabled': 'This account has been disabled.',
  'auth/operation-not-allowed': "This sign-in method isn't available right now.",
  'auth/account-exists-with-different-credential':
    'An account already uses this email with another sign-in method. Sign in that way instead.',
  // The user closed or replaced the Google popup: nothing to report.
  'auth/popup-closed-by-user': null,
  'auth/cancelled-popup-request': null,
}

/** The Firebase error code (`auth/…`) a thrown value carries, if any. */
export function authErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  return typeof error.code === 'string' ? error.code : undefined
}

/** A message for the form, or null when the error needs no message (popup closed). */
export function authErrorMessage(error: unknown): string | null {
  const code = authErrorCode(error)
  if (code !== undefined && Object.hasOwn(MESSAGES, code)) return MESSAGES[code]
  return GENERIC
}
