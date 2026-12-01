import { describe, expect, test } from "vitest";
import type { ErrorCode } from "../../convex/lib/errors";
import { ConvexError } from "convex/values";
import { ERROR_MESSAGES, GENERIC_ERROR_MESSAGE, errorCodeOf, errorMessage } from "./errors";

const CODES = [
  "UNAUTHENTICATED",
  "ACCOUNT_SUSPENDED",
  "FORBIDDEN",
  "NOT_FOUND",
  "VALIDATION",
  "BLOCKED",
  "RATE_LIMITED",
  "SPAM",
  "USERNAME_TAKEN",
  "SESSION_ACTIVE",
  "BANNED",
] as const satisfies readonly ErrorCode[];

// Fails typecheck if convex/lib/errors.ts gains a code this list does not name.
type Missing = Exclude<ErrorCode, (typeof CODES)[number]>;
const exhaustive: [Missing] extends [never] ? true : Missing = true;

describe("errorMessage", () => {
  test.each(CODES)("%s has a non-empty message", (code) => {
    expect(exhaustive).toBe(true);
    const message = errorMessage(code);
    expect(message.trim()).not.toBe("");
    expect(message).not.toBe(GENERIC_ERROR_MESSAGE);
  });

  test("covers exactly the Convex error codes", () => {
    expect(Object.keys(ERROR_MESSAGES).sort()).toEqual([...CODES].sort());
  });

  test("unknown or missing code falls back to the generic message", () => {
    expect(errorMessage("SOMETHING_ELSE")).toBe(GENERIC_ERROR_MESSAGE);
    expect(errorMessage(undefined)).toBe(GENERIC_ERROR_MESSAGE);
    expect(errorMessage("")).toBe(GENERIC_ERROR_MESSAGE);
    // Inherited object keys are not codes.
    expect(errorMessage("toString")).toBe(GENERIC_ERROR_MESSAGE);
  });
});

describe("errorCodeOf", () => {
  test("reads the code from a ConvexError payload", () => {
    expect(errorCodeOf(new ConvexError({ code: "RATE_LIMITED" }))).toBe("RATE_LIMITED");
  });

  test("passes a bare code string through", () => {
    expect(errorCodeOf("FORBIDDEN")).toBe("FORBIDDEN");
  });

  test("is undefined for errors without a code", () => {
    expect(errorCodeOf(new Error("boom"))).toBeUndefined();
    expect(errorCodeOf(new ConvexError("plain message"))).toBeUndefined();
    expect(errorCodeOf(null)).toBeUndefined();
  });
});
