import { ConvexError } from "convex/values";
import { expect, test } from "vitest";
import { type ErrorData, fail } from "./errors";

function caught(fn: () => unknown): unknown {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error("expected fn to throw");
}

test("fail throws ConvexError with code", () => {
  const err = caught(() => fail("FORBIDDEN"));
  expect(err).toBeInstanceOf(ConvexError);
  expect((err as ConvexError<ErrorData>).data.code).toBe("FORBIDDEN");
});

test("fail carries the optional message in the error data", () => {
  const err = caught(() => fail("NOT_FOUND", "post not found"));
  expect((err as ConvexError<ErrorData>).data).toEqual({
    code: "NOT_FOUND",
    message: "post not found",
  });
});
