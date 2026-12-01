import { ConvexError } from "convex/values";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import { requireRole, requireUser } from "../lib/auth";
import type { ErrorData } from "../lib/errors";
import { setup, signUp } from "../test/helpers.testing";

const ana = { tokenIdentifier: "firebase|uid-ana", subject: "uid-ana", email: "ana@example.test" };

/** The `code` of the ConvexError a promise rejects with. */
async function errorCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(ConvexError);
    return (err as ConvexError<ErrorData>).data.code;
  }
  throw new Error("expected the promise to reject");
}

describe("users", () => {
  test("me is null when signed out", async () => {
    const t = setup();
    expect(await t.query(api.users.me, {})).toBeNull();
  });

  test("me is null when signed in but no row exists yet", async () => {
    const t = setup();
    expect(await t.withIdentity(ana).query(api.users.me, {})).toBeNull();
  });

  test('ensureCurrent creates one active user with role "user"', async () => {
    const t = setup();
    const as = t.withIdentity(ana);
    const userId = await as.mutation(api.users.ensureCurrent, {});
    const users = await t.run((ctx) => ctx.db.query("users").collect());
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({
      _id: userId,
      tokenIdentifier: "firebase|uid-ana",
      firebaseUid: "uid-ana",
      email: "ana@example.test",
      role: "user",
      status: "active",
      verified: false,
    });
    expect(typeof users[0].createdAt).toBe("number");
    const me = await as.query(api.users.me, {});
    expect(me).toEqual({ user: users[0], profile: null });
  });

  test("ensureCurrent requires a signed-in caller", async () => {
    const t = setup();
    expect(await errorCode(t.mutation(api.users.ensureCurrent, {}))).toBe("UNAUTHENTICATED");
  });

  test("ensureCurrent is idempotent", async () => {
    // convex-test runs mutations one at a time, so this proves idempotency, not the
    // real two-tab race (Convex's optimistic concurrency control handles that).
    const t = setup();
    const as = t.withIdentity(ana);
    const [first, second] = await Promise.all([
      as.mutation(api.users.ensureCurrent, {}),
      as.mutation(api.users.ensureCurrent, {}),
    ]);
    expect(second).toBe(first);
    expect(await as.mutation(api.users.ensureCurrent, {})).toBe(first);
    const users = await t.run((ctx) => ctx.db.query("users").collect());
    expect(users).toHaveLength(1);
  });

  test("requireUser rejects signed-out callers", async () => {
    const t = setup();
    expect(await errorCode(t.run((ctx) => requireUser(ctx)))).toBe("UNAUTHENTICATED");
  });

  test("requireUser rejects deleted user", async () => {
    const t = setup();
    const { as, userId } = await signUp(t, "ana");
    await t.run((ctx) => ctx.db.patch("users", userId, { status: "deleted" }));
    expect(await errorCode(as.run((ctx) => requireUser(ctx)))).toBe("UNAUTHENTICATED");
    expect(await as.query(api.users.me, {})).toBeNull();
  });

  test("ensureCurrent refuses a deleted row", async () => {
    const t = setup();
    const { as, userId } = await signUp(t, "ana");
    await t.run((ctx) => ctx.db.patch("users", userId, { status: "deleted" }));
    expect(await errorCode(as.mutation(api.users.ensureCurrent, {}))).toBe("UNAUTHENTICATED");
    const users = await t.run((ctx) => ctx.db.query("users").collect());
    expect(users).toHaveLength(1);
    expect(users[0].status).toBe("deleted");
  });

  test("requireUser rejects suspended user", async () => {
    const t = setup();
    const { as, userId } = await signUp(t, "ana");
    await t.run((ctx) => ctx.db.patch("users", userId, { status: "suspended" }));
    expect(await errorCode(as.run((ctx) => requireUser(ctx)))).toBe("ACCOUNT_SUSPENDED");
  });

  test("requireUser returns the active caller's row", async () => {
    const t = setup();
    const { as, userId } = await signUp(t, "ana");
    const user = await as.run((ctx) => requireUser(ctx));
    expect(user._id).toBe(userId);
  });

  test("requireRole: admin satisfies moderator, user satisfies neither", async () => {
    const t = setup();
    const admin = await signUp(t, "root", { role: "admin" });
    const mod = await signUp(t, "mod", { role: "moderator" });
    const user = await signUp(t, "ana");
    expect((await admin.as.run((ctx) => requireRole(ctx, "moderator")))._id).toBe(admin.userId);
    expect((await admin.as.run((ctx) => requireRole(ctx, "admin")))._id).toBe(admin.userId);
    expect((await mod.as.run((ctx) => requireRole(ctx, "moderator")))._id).toBe(mod.userId);
    expect(await errorCode(mod.as.run((ctx) => requireRole(ctx, "admin")))).toBe("FORBIDDEN");
    expect(await errorCode(user.as.run((ctx) => requireRole(ctx, "moderator")))).toBe("FORBIDDEN");
  });

  test("signUp gives each username its own identity and row", async () => {
    const t = setup();
    const a = await signUp(t, "ana");
    const b = await signUp(t, "ben");
    expect(a.userId).not.toBe(b.userId);
    expect((await b.as.query(api.users.me, {}))?.user._id).toBe(b.userId);
  });
});
