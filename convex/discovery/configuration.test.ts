import { expect, test } from "vitest";
import { api, internal } from "../_generated/api";
import { errorCode, setup, signUp } from "../test/helpers.testing";

const category = { name: "Digital Art", slug: "digital-art" };

test("only an active administrator can manage categories and broadcast defaults", async () => {
  const t = setup();
  const moderator = await signUp(t, "config_mod", { role: "moderator" });
  const member = await signUp(t, "config_member");
  const admin = await signUp(t, "config_admin", { role: "admin" });
  const id = await admin.as.mutation(api.categories.create, category);
  const defaults = { categoryId: id, visibility: "followers" as const };

  expect(await t.query(api.configuration.liveDefaults, {})).toEqual({ categoryId: null, visibility: "public" });
  expect(await errorCode(t.query(api.categories.adminList, {}))).toBe("UNAUTHENTICATED");
  expect(await errorCode(member.as.mutation(api.categories.create, category))).toBe("FORBIDDEN");
  expect(await errorCode(moderator.as.query(api.categories.adminList, {}))).toBe("FORBIDDEN");
  expect(await errorCode(moderator.as.mutation(api.categories.rename, { categoryId: id, name: "Hidden" }))).toBe("FORBIDDEN");
  expect(await errorCode(member.as.mutation(api.categories.move, { categoryId: id, direction: "up" }))).toBe("FORBIDDEN");
  expect(await errorCode(moderator.as.mutation(api.categories.setArchived, { categoryId: id, archived: true }))).toBe("FORBIDDEN");
  expect(await errorCode(moderator.as.mutation(api.configuration.setLiveDefaults, defaults))).toBe("FORBIDDEN");
  await admin.as.mutation(api.configuration.setLiveDefaults, defaults);
  expect(await t.query(api.configuration.liveDefaults, {})).toEqual(defaults);
  await t.run((ctx) => ctx.db.patch("users", admin.userId, { status: "suspended" }));
  expect(await errorCode(admin.as.mutation(api.configuration.setLiveDefaults, defaults))).toBe("ACCOUNT_SUSPENDED");
});

test("category edits survive reseeding and archived categories retain their links", async () => {
  const t = setup();
  const admin = await signUp(t, "catalog_admin", { role: "admin" });
  await t.mutation(internal.categories.seed, {});
  const gaming = await t.query(api.categories.bySlug, { slug: "gaming" });
  expect(gaming).not.toBeNull();
  const gamingId = gaming!._id;
  const added = await admin.as.mutation(api.categories.create, category);
  expect((await t.query(api.categories.list, {})).at(-1)?._id).toBe(added);
  expect(await errorCode(admin.as.mutation(api.categories.create, { ...category, slug: " DIGITAL-ART " }))).toBe("VALIDATION");
  expect(await errorCode(admin.as.mutation(api.categories.create, { ...category, slug: "bad/path" }))).toBe("VALIDATION");
  await admin.as.mutation(api.categories.rename, { categoryId: gamingId, name: "Video Games" });
  await admin.as.mutation(api.categories.move, { categoryId: gamingId, direction: "down" });
  const ordered = await t.query(api.categories.list, {});
  expect(ordered.slice(0, 2).map(({ slug }) => slug)).toEqual(["music", "gaming"]);
  await admin.as.mutation(api.configuration.setLiveDefaults, { categoryId: gamingId, visibility: "private" });
  await admin.as.mutation(api.categories.setArchived, { categoryId: gamingId, archived: true });
  await t.mutation(internal.categories.seed, {});

  expect(await t.query(api.categories.list, {})).toEqual(ordered.filter(({ _id }) => _id !== gamingId));
  expect(await t.query(api.categories.bySlug, { slug: "gaming" })).toMatchObject({ _id: gamingId, name: "Video Games", archived: true });
  expect(await t.query(api.configuration.liveDefaults, {})).toEqual({ categoryId: null, visibility: "private" });
  expect(await errorCode(admin.as.mutation(api.configuration.setLiveDefaults, { categoryId: gamingId, visibility: "public" }))).toBe("VALIDATION");
  await admin.as.mutation(api.categories.setArchived, { categoryId: gamingId, archived: false });
  expect(await t.query(api.categories.list, {})).toEqual(ordered);
});

test("archiving a category preserves a prepared broadcast and prevents new assignments", async () => {
  const t = setup();
  const admin = await signUp(t, "archive_admin", { role: "admin" });
  const creator = await signUp(t, "archive_creator");
  const categoryId = await admin.as.mutation(api.categories.create, category);
  await t.run((ctx) => ctx.db.insert("live_streams", {
    creatorId: creator.userId, muxLiveStreamId: "fixture-stream", muxSignedPlaybackId: "fixture-playback", createdAt: 1, updatedAt: 1,
  }));
  const details = { title: "Painting session", categoryId, visibility: "public" as const };
  const { sessionId } = await creator.as.mutation(api.live.prepareSession, details);
  await admin.as.mutation(api.categories.setArchived, { categoryId, archived: true });

  await creator.as.mutation(api.live.updateSession, { sessionId, categoryId, title: "Painting session updated" });
  expect(await t.run((ctx) => ctx.db.get("live_stream_sessions", sessionId))).toMatchObject({ categoryId, title: "Painting session updated" });
  await creator.as.mutation(api.live.updateSession, { sessionId, categoryId: null });
  expect(await errorCode(creator.as.mutation(api.live.updateSession, { sessionId, categoryId }))).toBe("VALIDATION");
});
