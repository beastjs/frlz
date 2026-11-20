// Shared convex-test harness. The `.testing.ts` name (two dots) keeps this file
// out of `convex dev`/`convex deploy` pushes, like `*.test.ts`.
import { convexTest, type TestConvex } from "convex-test";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import schema from "../schema";

export type Test = TestConvex<typeof schema>;
/** A backend handle that calls functions as one signed-in user. */
export type TestAs = ReturnType<Test["withIdentity"]>;

/**
 * The single place Convex components are registered for tests, e.g.
 *   import { register as registerR2 } from "@convex-dev/r2/test";
 *   registerR2(t);
 */
function registerComponents(_t: Test): void {}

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
}

/**
 * Signs a new account in and creates its `users` row, exactly as the app does
 * (`users.ensureCurrent`), then claims `username` (`profiles.claimUsername`) unless
 * `claim: false`. The identity is derived from `username`, so each username is a
 * distinct account. `isPrivate` arrives in Task 6.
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
  return { as, userId };
}
