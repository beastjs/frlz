import type { ErrorCode } from '../../convex/lib/errors'

export type { ErrorCode }

/** Shown when an error carries no code, or one this map does not know. */
export const GENERIC_ERROR_MESSAGE = 'Something went wrong. Please try again.'

/**
 * One short, friendly line per Convex error code (`fail(code)` in convex/lib/errors.ts).
 * `satisfies` makes a new code a type error here until it has copy.
 */
export const ERROR_MESSAGES = {
  UNAUTHENTICATED: 'Sign in to continue.',
  ACCOUNT_SUSPENDED: 'Your account is suspended.',
  FORBIDDEN: "You don't have permission to do that.",
  NOT_FOUND: "We couldn't find that. It may have been removed.",
  VALIDATION: 'Some details need fixing. Check them and try again.',
  BLOCKED: "You can't interact with this account.",
  RATE_LIMITED: "You're going a little fast. Wait a moment and try again.",
  SPAM: 'Use three links or fewer and avoid repeating the same text.',
  USERNAME_TAKEN: 'That username is taken. Try another.',
  SESSION_ACTIVE: 'You already have a live session running.',
  BANNED: "You've been banned from this space.",
} as const satisfies Record<ErrorCode, string>

function isErrorCode(code: string): code is ErrorCode {
  return Object.hasOwn(ERROR_MESSAGES, code)
}

/** Friendly copy for an error code; anything unrecognised gets the generic message. */
export function errorMessage(code: ErrorCode | string | undefined): string {
  return code !== undefined && isErrorCode(code) ? ERROR_MESSAGES[code] : GENERIC_ERROR_MESSAGE
}

/**
 * The code carried by a thrown error: a ConvexError's `data.code` (see `fail()`), or a
 * bare code string. Undefined when there is none.
 */
export function errorCodeOf(error: unknown): string | undefined {
  if (typeof error === 'string') return error
  if (typeof error !== 'object' || error === null || !('data' in error)) return undefined
  const { data } = error
  if (typeof data !== 'object' || data === null || !('code' in data)) return undefined
  return typeof data.code === 'string' ? data.code : undefined
}
