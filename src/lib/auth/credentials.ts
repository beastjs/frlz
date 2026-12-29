// Client-side checks for the email forms, run before Firebase is asked.

export type AuthMode = 'signIn' | 'signUp'

export const MIN_PASSWORD_LENGTH = 8

export interface FieldError {
  field: 'email' | 'password'
  message: string
}

// Deliberately loose: Firebase is the real check. This catches typos before a round trip.
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function validateEmail(email: string): FieldError | null {
  const trimmed = email.trim()
  if (trimmed === '') return { field: 'email', message: 'Enter your email.' }
  if (!EMAIL_SHAPE.test(trimmed)) return { field: 'email', message: 'Enter a valid email address.' }
  return null
}

/** The first problem with the form, or null when it can be sent. */
export function validateCredentials(mode: AuthMode, email: string, password: string): FieldError | null {
  const emailError = validateEmail(email)
  if (emailError) return emailError
  if (password === '') return { field: 'password', message: 'Enter your password.' }
  if (mode === 'signUp' && password.length < MIN_PASSWORD_LENGTH) {
    return { field: 'password', message: `Use at least ${MIN_PASSWORD_LENGTH} characters.` }
  }
  return null
}
