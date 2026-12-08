/// <reference types="vite/client" />
// Shared convex-test harness. The `.testing.ts` name (two dots) keeps this file
// out of `convex dev`/`convex deploy` pushes, like `*.test.ts`.
import presenceTest from "@convex-dev/presence/test";
import r2Test from "@convex-dev/r2/test";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import shardedCounterTest from "@convex-dev/sharded-counter/test";
import stripeTest from "@convex-dev/stripe/test";
import workpoolTest from "@convex-dev/workpool/test";
import muxSchema from "@mux/convex/schema";
import { convexTest, type TestConvex } from "convex-test";
import { ConvexError } from "convex/values";
import { expect } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ErrorData } from "../lib/errors";
import schema from "../schema";

export type Test = TestConvex<typeof schema>;

/** The `mux` component's function modules (its folder holds `_generated/`, as convex-test needs). */
const muxModules = import.meta.glob(["../../node_modules/@mux/convex/*.ts", "../../node_modules/@mux/convex/_generated/*.ts"]);
/** A backend handle that calls functions as one signed-in user. */
export type TestAs = ReturnType<Test["withIdentity"]>;

/**
 * The single place Convex components are registered for tests: every component
 * `convex/convex.config.ts` uses, through its `/test` helper.
 */
function registerComponents(t: Test): void {
  // @mux/convex ships no /test helper: register its schema and modules directly.
  t.registerComponent("mux", muxSchema, muxModules);
  r2Test.register(t);
  shardedCounterTest.register(t);
  stripeTest.register(t);
  stripeTest.register(t, "premiumStripe");
  workpoolTest.register(t, "feedPool");
  workpoolTest.register(t, "notifyPool");
  workpoolTest.register(t, "deletionPool");
  rateLimiterTest.register(t);
  presenceTest.register(t);
}

/** A fresh in-memory backend per test. convex-test finds `convex/` itself. */
export function setup(): Test {
  const t = convexTest(schema);
  registerComponents(t);
  return t;
}

export interface SignUpOptions {
  role?: "user" | "moderator" | "admin";
  /** Claim `username` (display name = username). Default true; false leaves the account at onboarding. */
  claim?: boolean;
  /** Make the account private (`profiles.isPrivate`). Needs a claimed username. */
  isPrivate?: boolean;
}

/**
 * Signs a new account in and creates its `users` row, exactly as the app does
 * (`users.ensureCurrent`), then claims `username` (`profiles.claimUsername`) unless
 * `claim: false`. The identity is derived from `username`, so each username is a
 * distinct account. `isPrivate: true` then switches the account to private
 * (`settings.update`).
 */
export async function signUp(
  t: Test,
  username: string,
  opts: SignUpOptions = {},
): Promise<{ as: TestAs; userId: Id<"users"> }> {
  const uid = `uid-${username}`;
  const as = t.withIdentity({
    tokenIdentifier: `firebase|${uid}`,
    subject: uid,
    email: `${username}@example.test`,
  });
  const userId = await as.mutation(api.users.ensureCurrent, {});
  if (opts.role !== undefined && opts.role !== "user") {
    const role = opts.role;
    await t.run((ctx) => ctx.db.patch("users", userId, { role }));
  }
  if (opts.claim !== false) {
    await as.mutation(api.profiles.claimUsername, { username, displayName: username });
  }
  if (opts.isPrivate === true) {
    await as.mutation(api.settings.update, { isPrivate: true });
  }
  return { as, userId };
}

/** The `code` of the ConvexError a promise rejects with. */
export async function errorCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(ConvexError);
    return (err as ConvexError<ErrorData>).data.code;
  }
  throw new Error("expected the promise to reject");
}
