import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import { seedToken } from "../apiTokens/fixtures.testing";
import { errorCode, setup, signUp } from "../test/helpers.testing";

const page = { paginationOpts: { numItems: 20, cursor: null } };
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test("a regular member cannot access staff reads or write roles", async () => {
  const t = setup();
  const member = await signUp(t, "member");
  const moderator = await signUp(t, "queue_mod", { role: "moderator" });
  expect(await errorCode(member.as.query(api.admin.listReports, { status: "open", ...page }))).toBe("FORBIDDEN");
  expect(await errorCode(member.as.query(api.admin.dashboard, {}))).toBe("FORBIDDEN");
  expect(await errorCode(member.as.query(api.admin.listUsers, page))).toBe("FORBIDDEN");
  expect(await errorCode(member.as.query(api.admin.liveNow, {}))).toBe("FORBIDDEN");
  expect(await errorCode(member.as.query(api.admin.listLog, page))).toBe("FORBIDDEN");
  expect(await errorCode(moderator.as.mutation(api.admin.setRole, { userId: member.userId, role: "admin" }))).toBe("FORBIDDEN");
});

test("demoting a moderator revokes queue access for their existing identity", async () => {
  const t = setup();
  const admin = await signUp(t, "demotion_admin", { role: "admin" });
  const moderator = await signUp(t, "demotion_mod", { role: "moderator" });
  const author = await signUp(t, "demotion_author");
  const postId = await author.as.mutation(api.posts.create, { type: "text", text: "Reported post", visibility: "public" });
  const { reportId } = await moderator.as.mutation(api.reports.create, { targetType: "post", targetId: postId, reason: "spam" });
  const queue = { status: "open" as const, ...page };
  expect((await moderator.as.query(api.admin.listReports, queue)).page).toMatchObject([{ reportId }]);

  await admin.as.mutation(api.admin.setRole, { userId: moderator.userId, role: "user" });
  expect(await errorCode(moderator.as.query(api.admin.listReports, queue))).toBe("FORBIDDEN");
  expect(await errorCode(moderator.as.mutation(api.admin.resolveReport, { reportId, action: "remove" }))).toBe("FORBIDDEN");
  expect((await admin.as.query(api.admin.listReports, queue)).page).toMatchObject([{ reportId, action: null }]);
  expect(await t.query(api.posts.get, { postId })).toMatchObject({ postId, status: "published" });
  expect((await admin.as.query(api.admin.listLog, page)).page).toMatchObject([{ action: "set_role", targetId: moderator.userId }]);
});

test("deployment bootstrap promotes only the first active admin by username", async () => {
  const t = setup();
  const first = await signUp(t, "first_admin");
  const second = await signUp(t, "second_admin");
  expect(await t.mutation(internal.admin.bootstrap, { username: "FIRST_ADMIN" })).toEqual({ username: "first_admin", changed: true });
  expect(await t.mutation(internal.admin.bootstrap, { username: "first_admin" })).toEqual({ username: "first_admin", changed: false });
  expect(await errorCode(t.mutation(internal.admin.bootstrap, { username: "second_admin" }))).toBe("FORBIDDEN");
  expect((await first.as.query(api.admin.listLog, page)).page).toMatchObject([{ action: "bootstrap_admin" }]);
  expect(await errorCode(second.as.query(api.admin.dashboard, {}))).toBe("FORBIDDEN");
});

test("duplicate reports from the same person return the original report and hidden targets cannot be reported", async () => {
  const t = setup();
  const author = await signUp(t, "author");
  const reporter = await signUp(t, "reporter");
  const moderator = await signUp(t, "queue_mod", { role: "moderator" });
  const admin = await signUp(t, "site_admin", { role: "admin" });
  const postId = await author.as.mutation(api.posts.create, { type: "text", text: "Public text", visibility: "public" });
  const hidden = await author.as.mutation(api.posts.create, { type: "text", text: "Followers only", visibility: "followers" });
  const args = { targetType: "post", targetId: postId, reason: "spam" } as const;
  const first = await reporter.as.mutation(api.reports.create, args);
  expect(await reporter.as.mutation(api.reports.create, { ...args, reason: "other" })).toEqual({ reportId: first.reportId, duplicate: true });
  expect(await errorCode(reporter.as.mutation(api.reports.create, { ...args, targetId: hidden }))).toBe("NOT_FOUND");
  expect(await t.query(api.posts.get, { postId: hidden })).toBeNull();
  expect(await admin.as.query(api.posts.get, { postId: hidden })).toMatchObject({ postId: hidden });
  const queue = await moderator.as.query(api.admin.listReports, { status: "open", ...page });
  expect(queue.page).toMatchObject([{ reportId: first.reportId, reason: "spam", preview: { text: "Public text" } }]);
});

test("removing a reported post sets its status to removed and hides it from feeds and discovery", async () => {
  const t = setup();
  const author = await signUp(t, "author");
  const reporter = await signUp(t, "reporter");
  const moderator = await signUp(t, "queue_mod", { role: "moderator" });
  await reporter.as.mutation(api.follows.follow, { userId: author.userId });
  const postId = await author.as.mutation(api.posts.create, { type: "text", text: "Test note #topic", visibility: "public" });
  await t.finishAllScheduledFunctions(vi.runAllTimers, 100);
  await t.mutation(internal.discovery.scores.refreshPosts, {});
  expect((await reporter.as.query(api.feed.following, page)).page.map((post) => post.postId)).toContain(postId);
  expect((await reporter.as.query(api.feed.discover, page)).page.map((post) => post.postId)).toContain(postId);
  const { reportId } = await reporter.as.mutation(api.reports.create, { targetType: "post", targetId: postId, reason: "spam" });
  await moderator.as.mutation(api.admin.resolveReport, { reportId, action: "remove" });
  await moderator.as.mutation(api.admin.resolveReport, { reportId, action: "remove" });
  expect((await t.run((ctx) => ctx.db.get("posts", postId)))?.status).toBe("removed");
  expect(await t.query(api.posts.get, { postId })).toBeNull();
  expect(await author.as.query(api.posts.count, { userId: author.userId })).toBe(0);
  expect((await reporter.as.query(api.feed.following, page)).page).toEqual([]);
  expect((await reporter.as.query(api.feed.discover, page)).page).toEqual([]);
  expect((await t.query(api.hashtags.posts, { tag: "topic", ...page })).page).toEqual([]);
  expect((await moderator.as.query(api.admin.listLog, page)).page).toMatchObject([{ action: "report_remove", targetId: postId }]);
});

test("suspended users can read while writes are refused and admin changes are logged", async () => {
  const t = setup();
  const admin = await signUp(t, "site_admin", { role: "admin" });
  const author = await signUp(t, "author");
  const reader = await signUp(t, "reader");
  const create = { type: "text", text: "A public post", visibility: "public" } as const;
  const postId = await author.as.mutation(api.posts.create, create);
  await admin.as.mutation(api.admin.setVerified, { userId: reader.userId, verified: true });
  await admin.as.mutation(api.admin.setRole, { userId: reader.userId, role: "moderator" });
  const token = await seedToken(t, reader.userId);
  await admin.as.mutation(api.admin.suspend, { userId: reader.userId, reason: "Repeated violations" });
  expect(await reader.as.query(api.posts.get, { postId })).not.toBeNull();
  expect((await reader.as.query(api.feed.following, page)).page).toEqual([]);
  expect(await errorCode(reader.as.mutation(api.posts.create, create))).toBe("ACCOUNT_SUSPENDED");
  expect(await errorCode(reader.as.mutation(api.reports.create, { targetType: "post", targetId: postId, reason: "other" }))).toBe("ACCOUNT_SUSPENDED");
  await admin.as.mutation(api.admin.unsuspend, { userId: reader.userId });
  expect((await t.run(ctx => ctx.db.get("api_tokens", token)))?.revokedAt).toBeDefined();
  const { reportId } = await reader.as.mutation(api.reports.create, { targetType: "post", targetId: postId, reason: "other" });
  await admin.as.mutation(api.admin.resolveReport, { reportId, action: "dismiss" });
  const log = await admin.as.query(api.admin.listLog, page);
  expect(log.page.map((row) => row.action).sort()).toEqual(["report_dismiss", "set_role", "set_verified", "suspend_user", "unsuspend_user"]);
  expect((await admin.as.query(api.admin.listUsers, { q: "rea", ...page })).page).toMatchObject([{ userId: reader.userId, verified: true, role: "moderator", status: "active" }]);
});

test("profile, comment, broadcast and chat reports reach the same queue and apply per-target actions", async () => {
  const t = setup();
  const author = await signUp(t, "author");
  const reporter = await signUp(t, "reader");
  const moderator = await signUp(t, "queue_mod", { role: "moderator" });
  const postId = await reporter.as.mutation(api.posts.create, { type: "text", text: "Discussion", visibility: "public" });
  const comment = await author.as.mutation(api.comments.create, { postId, text: "Reported comment" });
  const sessionId = await t.run(async (ctx) => {
    const now = Date.now();
    const streamId = await ctx.db.insert("live_streams", {
      creatorId: author.userId, muxLiveStreamId: "lc-report", muxSignedPlaybackId: "signed-private-fixture",
      createdAt: now, updatedAt: now,
    });
    return await ctx.db.insert("live_stream_sessions", {
      streamId, creatorId: author.userId, title: "Reported broadcast", status: "live", startedAt: now,
      visibility: "public", listed: true, chatMode: "open", slowModeSeconds: 0,
      viewerCount: 2, peakViewerCount: 2, createdAt: now, updatedAt: now,
    });
  });
  const message = await author.as.mutation(api.chat.send, { sessionId, content: "Reported chat" });
  const report = async (targetType: "user" | "comment" | "live_session" | "chat_message", targetId: string) =>
    (await reporter.as.mutation(api.reports.create, { targetType, targetId, reason: "harassment" })).reportId;
  const userReport = await report("user", author.userId);
  const commentReport = await report("comment", comment.commentId);
  const sessionReport = await report("live_session", sessionId);
  const chatReport = await report("chat_message", message.messageId);
  const queue = await moderator.as.query(api.admin.listReports, { status: "open", ...page });
  expect(queue.page).toHaveLength(4);
  expect(queue.page.map((row) => row.preview?.text)).toContain("Reported chat");
  expect(JSON.stringify(await moderator.as.query(api.admin.liveNow, {}))).not.toContain("signed-private-fixture");

  await moderator.as.mutation(api.admin.resolveReport, { reportId: commentReport, action: "remove" });
  await moderator.as.mutation(api.admin.resolveReport, { reportId: chatReport, action: "remove" });
  expect((await t.run((ctx) => ctx.db.get("comments", comment.commentId)))?.deletedAt).toBeDefined();
  expect((await t.run((ctx) => ctx.db.get("live_stream_chat_messages", message.messageId)))?.deletedAt).toBeDefined();
  expect(await errorCode(moderator.as.mutation(api.admin.resolveReport, { reportId: sessionReport, action: "remove" }))).toBe("FORBIDDEN");
  await moderator.as.mutation(api.admin.resolveReport, { reportId: sessionReport, action: "hide" });
  expect(await reporter.as.query(api.live.getForViewer, { sessionId })).toBeNull();
  expect((await t.run((ctx) => ctx.db.get("live_stream_sessions", sessionId)))?.listed).toBe(false);
  const token = await seedToken(t, author.userId);
  await moderator.as.mutation(api.admin.resolveReport, { reportId: userReport, action: "suspend_user" });
  expect((await t.run(ctx => ctx.db.get("api_tokens", token)))?.revokedAt).toBeDefined();
  expect((await t.run((ctx) => ctx.db.get("live_stream_sessions", sessionId)))?.status).toBe("ended");
  expect(await errorCode(author.as.mutation(api.chat.send, { sessionId, content: "Attempt" }))).toBe("ACCOUNT_SUSPENDED");
});
