import { ConvexError } from "convex/values";

export type ErrorCode =
  | "UNAUTHENTICATED"
  | "ACCOUNT_SUSPENDED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION"
  | "BLOCKED"
  | "RATE_LIMITED"
  | "SPAM"
  | "USERNAME_TAKEN"
  | "SESSION_ACTIVE"
  | "BANNED";

/** Extra details an error may carry. */
export type ErrorDetails = {
  /** `RATE_LIMITED`: how long until trying again can work (ms, whole). */
  retryAfter?: number;
};

/** Payload carried by every app error; clients read it from `err.data`. */
export type ErrorData = { code: ErrorCode; message?: string } & ErrorDetails;

/** Abort the current Convex function with a typed, client-visible error. */
export function fail(code: ErrorCode, message?: string, details: ErrorDetails = {}): never {
  const data: ErrorData = message === undefined ? { code } : { code, message };
  if (details.retryAfter !== undefined) data.retryAfter = Math.max(0, Math.ceil(details.retryAfter));
  throw new ConvexError(data);
}
