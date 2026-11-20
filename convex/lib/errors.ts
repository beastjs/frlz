import { ConvexError } from "convex/values";

export type ErrorCode =
  | "UNAUTHENTICATED"
  | "ACCOUNT_SUSPENDED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION"
  | "BLOCKED"
  | "RATE_LIMITED"
  | "USERNAME_TAKEN"
  | "SESSION_ACTIVE"
  | "BANNED";

/** Payload carried by every app error; clients read it from `err.data`. */
export type ErrorData = { code: ErrorCode; message?: string };

/** Abort the current Convex function with a typed, client-visible error. */
export function fail(code: ErrorCode, message?: string): never {
  const data: ErrorData = message === undefined ? { code } : { code, message };
  throw new ConvexError(data);
}
