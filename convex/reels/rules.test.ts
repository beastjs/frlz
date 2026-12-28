import { expect, test } from "vitest";
import { isReelVideo } from "./rules";

test.each([
  [90, 9 / 16, true],
  [90.9, 1, true],
  [91, 1, false],
  [30, 1.01, true],
  [30, 1.02, false],
  [30, 16 / 9, false],
  [0, 1, false],
])("%s s at %s is a reel: %s", (durationSeconds, aspectRatio, expected) => {
  expect(isReelVideo({ durationSeconds, aspectRatio })).toBe(expected);
});

test("unknown length or shape is not a reel", () => {
  expect(isReelVideo({ aspectRatio: 1 })).toBe(false);
  expect(isReelVideo({ durationSeconds: 30, aspectRatio: null })).toBe(false);
});
