import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import { errorCode, setup, signUp } from "../test/helpers.testing";
import { RESERVED_USERNAMES, validateUsername } from "./username";

describe("validateUsername", () => {
  test("accepts letters, digits and underscores, any case, 3 to 30 chars", () => {
    expect(validateUsername("ana")).toBeNull();
    expect(validateUsername("Ana_99")).toBeNull();
    expect(validateUsername("a".repeat(30))).toBeNull();
  });

  test("explains each rejection", () => {
    expect(validateUsername("ab")).toEqual(expect.any(String));
    expect(validateUsername("a".repeat(31))).toEqual(expect.any(String));
    expect(validateUsername("ana.b")).toEqual(expect.any(String));
    expect(validateUsername("Admin")).toEqual(expect.any(String));
  });

  test("checks the typed characters, not just their lowercase", () => {
    // U+212A KELVIN SIGN lowercases to "k"; the dotted capital I lowercases to "i" + a combining dot.
    expect(validateUsername("\u212Aate")).toEqual(expect.any(String));
    expect(validateUsername("\u0130van")).toEqual(expect.any(String));
  });

  test("reserves every route word", () => {
    for (const name of RESERVED_USERNAMES) expect(validateUsername(name)).not.toBeNull();
  });
});

describe("profiles", () => {
  test("me returns ProfileView after claimUsername", async () => {
    const t = setup();
    const { as, userId } = await signUp(t, "ana", { claim: false });
    expect((await as.query(api.users.me, {}))?.profile).toBeNull();

    await as.mutation(api.profiles.claimUsername, { username: "Ana", displayName: "  Ana Lima  " });
    const me = await as.query(api.users.me, {});
    expect(me?.user._id).toBe(userId);
    expect(me?.profile).toEqual({
      userId,
      username: "Ana",
      displayName: "Ana Lima",
      avatarUrl: null,
      coverUrl: null,
      isPrivate: false,
      verified: false,
      isSelf: true,
    });
  });

  test("claimUsername twice is rejected", async () => {
    const t = setup();
    const { as } = await signUp(t, "ana");
    expect(await errorCode(as.mutation(api.profiles.claimUsername, { username: "ana_two", displayName: "Ana" }))).toBe(
      "VALIDATION",
    );
    const profiles = await t.run((ctx) => ctx.db.query("profiles").collect());
    expect(profiles).toHaveLength(1);
  });

  test("claimUsername requires a signed-in caller", async () => {
    const t = setup();
    expect(await errorCode(t.mutation(api.profiles.claimUsername, { username: "ana", displayName: "Ana" }))).toBe(
      "UNAUTHENTICATED",
    );
  });

  test("getByUsername returns null for unknown name", async () => {
    const t = setup();
    await signUp(t, "ana");
    expect(await t.query(api.users.getByUsername, { username: "nobody" })).toBeNull();
  });

  test("getByUsername finds a profile in any case, for anyone", async () => {
    const t = setup();
    const ana = await signUp(t, "ana");
    const ben = await signUp(t, "ben");
    const anonymous = await t.query(api.users.getByUsername, { username: "ANA" });
    expect(anonymous).toMatchObject({ userId: ana.userId, username: "ana", isSelf: false });
    expect(await ben.as.query(api.users.getByUsername, { username: "ana" })).toMatchObject({ isSelf: false });
    expect(await ana.as.query(api.users.getByUsername, { username: "ana" })).toMatchObject({ isSelf: true });
  });

  test("getByUsername hides deleted accounts", async () => {
    const t = setup();
    const { userId } = await signUp(t, "ana");
    await t.run((ctx) => ctx.db.patch("users", userId, { status: "deleted" }));
    expect(await t.query(api.users.getByUsername, { username: "ana" })).toBeNull();
  });

  test("username is case-insensitive unique", async () => {
    const t = setup();
    const first = await signUp(t, "first", { claim: false });
    const second = await signUp(t, "second", { claim: false });
    await first.as.mutation(api.profiles.claimUsername, { username: "Ana", displayName: "Ana" });
    expect(await errorCode(second.as.mutation(api.profiles.claimUsername, { username: "ana", displayName: "Ana" }))).toBe(
      "USERNAME_TAKEN",
    );
  });

  test("isUsernameAvailable follows claims, ignoring case", async () => {
    const t = setup();
    const { as } = await signUp(t, "ben", { claim: false });
    expect(await as.query(api.profiles.isUsernameAvailable, { username: "ana" })).toBe(true);
    await signUp(t, "Ana");
    expect(await as.query(api.profiles.isUsernameAvailable, { username: "ANA" })).toBe(false);
    expect(await as.query(api.profiles.isUsernameAvailable, { username: "admin" })).toBe(false);
    expect(await as.query(api.profiles.isUsernameAvailable, { username: "a" })).toBe(false);
  });

  test("rejects reserved names", async () => {
    const t = setup();
    const { as } = await signUp(t, "ana", { claim: false });
    for (const username of ["admin", "Settings", "me", "u", "onboarding"]) {
      expect(await errorCode(as.mutation(api.profiles.claimUsername, { username, displayName: "Ana" }))).toBe("VALIDATION");
    }
  });

  test("rejects bad characters", async () => {
    const t = setup();
    const { as } = await signUp(t, "ana", { claim: false });
    for (const username of ["ana.lima", "ana lima", "ana-lima", "ána", "ana!"]) {
      expect(await errorCode(as.mutation(api.profiles.claimUsername, { username, displayName: "Ana" }))).toBe("VALIDATION");
    }
  });

  test("rejects names that only become valid once lowercased", async () => {
    const t = setup();
    const { as } = await signUp(t, "ana", { claim: false });
    expect(await errorCode(as.mutation(api.profiles.claimUsername, { username: "\u212Aate", displayName: "Kate" }))).toBe(
      "VALIDATION",
    );
    expect(await as.query(api.profiles.isUsernameAvailable, { username: "\u212Aate" })).toBe(false);
  });

  test("rejects 2-char and 31-char names", async () => {
    const t = setup();
    const { as } = await signUp(t, "ana", { claim: false });
    for (const username of ["ab", "a".repeat(31)]) {
      expect(await errorCode(as.mutation(api.profiles.claimUsername, { username, displayName: "Ana" }))).toBe("VALIDATION");
    }
    await as.mutation(api.profiles.claimUsername, { username: "a".repeat(30), displayName: "Ana" });
  });

  test("display name is trimmed and 1 to 50 chars", async () => {
    const t = setup();
    const { as } = await signUp(t, "ana", { claim: false });
    expect(await errorCode(as.mutation(api.profiles.claimUsername, { username: "ana", displayName: "   " }))).toBe("VALIDATION");
    expect(
      await errorCode(as.mutation(api.profiles.claimUsername, { username: "ana", displayName: "x".repeat(51) })),
    ).toBe("VALIDATION");
    expect(await errorCode(as.mutation(api.users.updateMe, { displayName: "" }))).toBe("VALIDATION");
  });

  test("updateMe changes display name, bio and website, and clears them", async () => {
    const t = setup();
    const { as } = await signUp(t, "ana");
    await as.mutation(api.users.updateMe, { displayName: " Ana L. ", bio: " Painter. ", website: "https://ana.example" });
    expect((await as.query(api.users.me, {}))?.profile).toMatchObject({
      displayName: "Ana L.",
      bio: "Painter.",
      website: "https://ana.example",
    });
    await as.mutation(api.users.updateMe, { bio: "", website: " " });
    const profile = (await as.query(api.users.me, {}))?.profile;
    expect(profile).toMatchObject({ displayName: "Ana L." });
    expect(profile).not.toHaveProperty("bio");
    expect(profile).not.toHaveProperty("website");
  });

  test("bio over 160 chars rejected", async () => {
    const t = setup();
    const { as } = await signUp(t, "ana");
    await as.mutation(api.users.updateMe, { bio: "x".repeat(160) });
    expect(await errorCode(as.mutation(api.users.updateMe, { bio: "x".repeat(161) }))).toBe("VALIDATION");
  });

  test("website must be https", async () => {
    const t = setup();
    const { as } = await signUp(t, "ana");
    for (const website of ["http://ana.example", "ana.example", "javascript:alert(1)", "https://", "ftp://ana.example"]) {
      expect(await errorCode(as.mutation(api.users.updateMe, { website }))).toBe("VALIDATION");
    }
    await as.mutation(api.users.updateMe, { website: "https://ana.example/work" });
  });

  test("website may not carry a username or password", async () => {
    const t = setup();
    const { as } = await signUp(t, "ana");
    for (const website of ["https://google.com@evil.example", "https://ana:secret@ana.example", "https://:pw@ana.example"]) {
      expect(await errorCode(as.mutation(api.users.updateMe, { website }))).toBe("VALIDATION");
    }
  });

  test("updateMe needs a signed-in caller with a profile", async () => {
    const t = setup();
    expect(await errorCode(t.mutation(api.users.updateMe, { bio: "hi" }))).toBe("UNAUTHENTICATED");
    const { as } = await signUp(t, "ana", { claim: false });
    expect(await errorCode(as.mutation(api.users.updateMe, { bio: "hi" }))).toBe("VALIDATION");
  });

  test("suspended account cannot edit its profile", async () => {
    const t = setup();
    const { as, userId } = await signUp(t, "ana");
    await t.run((ctx) => ctx.db.patch("users", userId, { status: "suspended" }));
    expect(await errorCode(as.mutation(api.users.updateMe, { bio: "hi" }))).toBe("ACCOUNT_SUSPENDED");
  });

  test("suspended account cannot claim a username", async () => {
    const t = setup();
    const { as, userId } = await signUp(t, "ana", { claim: false });
    await t.run((ctx) => ctx.db.patch("users", userId, { status: "suspended" }));
    expect(await errorCode(as.mutation(api.profiles.claimUsername, { username: "ana", displayName: "Ana" }))).toBe(
      "ACCOUNT_SUSPENDED",
    );
    expect(await t.run((ctx) => ctx.db.query("profiles").collect())).toEqual([]);
  });

  test("searchText follows the username and display name", async () => {
    const t = setup();
    const { as } = await signUp(t, "Ana");
    await as.mutation(api.users.updateMe, { displayName: "Ana Lima" });
    const [profile] = await t.run((ctx) => ctx.db.query("profiles").collect());
    expect(profile.searchText).toBe("ana ana lima");
    expect(profile.usernameLower).toBe("ana");
  });
});
