import { expect, test } from "vitest";
import { api } from "../_generated/api";
import { errorCode, setup, signUp } from "../test/helpers.testing";
import { DELETION_BATCH, purgeAccountRows } from "../users/deletionRows";

const paginationOpts = { cursor: null, numItems: 20 };

test("two participants share one private conversation and can page through real messages", async () => {
  const t = setup();
  const alex = await signUp(t, "alex");
  const lee = await signUp(t, "lee");
  const unrelated = await signUp(t, "stranger", { role: "admin" });
  const getThread = () => alex.as.query(api.messages.getThread, { peerFromUrl: lee.userId });
  expect(await getThread()).toMatchObject({ canSend: true, conversationId: null });
  expect(await alex.as.query(api.messages.getThread, { peerFromUrl: "bad-url" })).toBeNull();
  expect(await alex.as.query(api.messages.getThread, { peerFromUrl: alex.userId })).toBeNull();
  const first = await alex.as.mutation(api.messages.send, { peerId: lee.userId, text: "  Hello Lee!  " });
  const second = await lee.as.mutation(api.messages.send, { peerId: alex.userId, text: "Hi Alex" });

  const { conversationId } = (await getThread())!;
  expect(conversationId).not.toBeNull();
  expect(await lee.as.query(api.messages.getThread, { peerFromUrl: alex.userId })).toMatchObject({ conversationId });
  const args = { conversationId: conversationId!, paginationOpts: { ...paginationOpts, numItems: 1 } };
  const page = await alex.as.query(api.messages.listMessages, args);
  expect(page.page).toMatchObject([{ messageId: second, text: "Hi Alex", isMine: false }]);
  expect((await alex.as.query(api.messages.listMessages, {
    ...args, paginationOpts: { ...args.paginationOpts, cursor: page.continueCursor },
  })).page).toMatchObject([{ messageId: first, text: "Hello Lee!", isMine: true }]);

  expect((await t.query(api.messages.listMessages, args)).page).toEqual([]);
  expect((await unrelated.as.query(api.messages.listMessages, args)).page).toEqual([]);
  expect((await unrelated.as.query(api.messages.listInbox, { paginationOpts })).page).toEqual([]);
  await unrelated.as.mutation(api.messages.markRead, { conversationId: conversationId!, through: second });
  expect((await getThread())?.unread).toBe(true);
});

test("concurrent first sends create one conversation and both recipients keep their unread state", async () => {
  const t = setup();
  const alex = await signUp(t, "alex");
  const lee = await signUp(t, "lee");
  const ids = await Promise.all([
    alex.as.mutation(api.messages.send, { peerId: lee.userId, text: "Hi Lee" }),
    lee.as.mutation(api.messages.send, { peerId: alex.userId, text: "Hi Alex" }),
  ]);
  const [alexInbox, leeInbox] = await Promise.all([
    alex.as.query(api.messages.listInbox, { paginationOpts }),
    lee.as.query(api.messages.listInbox, { paginationOpts }),
  ]);
  expect(alexInbox.page).toHaveLength(1);
  expect(leeInbox.page).toHaveLength(1);
  const conversationId = alexInbox.page[0]!.conversationId;
  expect(leeInbox.page[0]).toMatchObject({ conversationId, unread: true });
  expect(alexInbox.page[0]!.unread).toBe(true);
  const history = await alex.as.query(api.messages.listMessages, { conversationId, paginationOpts });
  expect(history.page.map((message) => message.messageId)).toEqual(expect.arrayContaining(ids));
});

test("a stale read marker cannot clear a later message", async () => {
  const t = setup();
  const alex = await signUp(t, "alex");
  const lee = await signUp(t, "lee");
  const first = await alex.as.mutation(api.messages.send, { peerId: lee.userId, text: "First" });
  const inbox = () => lee.as.query(api.messages.listInbox, { paginationOpts });
  const { conversationId } = (await inbox()).page[0]!;
  const second = await alex.as.mutation(api.messages.send, { peerId: lee.userId, text: "Second" });
  await lee.as.mutation(api.messages.markRead, { conversationId, through: first });
  expect((await inbox()).page[0]).toMatchObject({ unread: true, lastMessage: { messageId: second } });
  await lee.as.mutation(api.messages.markRead, { conversationId, through: second });
  expect((await inbox()).page[0]!.unread).toBe(false);
  expect((await alex.as.query(api.messages.listInbox, { paginationOpts })).page[0]!.unread).toBe(false);
});

test("private profiles require an approved follow to start, and a block closes both directions", async () => {
  const t = setup();
  const alex = await signUp(t, "alex");
  const lee = await signUp(t, "lee", { isPrivate: true });
  const sendToLee = () => alex.as.mutation(api.messages.send, { peerId: lee.userId, text: "Hello" });
  const getThread = () => alex.as.query(api.messages.getThread, { peerFromUrl: lee.userId });
  expect(await errorCode(sendToLee())).toBe("FORBIDDEN");
  expect(await getThread()).toMatchObject({ canSend: false });
  await alex.as.mutation(api.follows.follow, { userId: lee.userId });
  expect(await errorCode(sendToLee())).toBe("FORBIDDEN");
  const request = (await lee.as.query(api.follows.listRequests, { paginationOpts })).page[0]!;
  await lee.as.mutation(api.follows.respondToRequest, { requestId: request.requestId, accept: true });
  await sendToLee();
  const { conversationId } = (await alex.as.query(api.messages.listInbox, { paginationOpts })).page[0]!;
  await alex.as.mutation(api.follows.unfollow, { userId: lee.userId });
  expect(await getThread()).toMatchObject({ canSend: true });

  await lee.as.mutation(api.blocks.block, { userId: alex.userId });
  expect(await getThread()).toBeNull();
  expect(await lee.as.query(api.messages.getThread, { peerFromUrl: alex.userId })).toBeNull();
  expect((await lee.as.query(api.messages.listInbox, { paginationOpts })).page).toEqual([]);
  expect((await alex.as.query(api.messages.listInbox, { paginationOpts })).page).toEqual([]);
  expect((await alex.as.query(api.messages.listMessages, { conversationId, paginationOpts })).page).toEqual([]);
  expect((await lee.as.query(api.messages.listMessages, { conversationId, paginationOpts })).page).toEqual([]);
  expect(await errorCode(sendToLee())).toBe("NOT_FOUND");
  expect(await errorCode(lee.as.mutation(api.messages.send, { peerId: alex.userId, text: "Reply" }))).toBe("NOT_FOUND");
});

test("send enforces authentication, content validation, and account status", async () => {
  const t = setup();
  const alex = await signUp(t, "alex");
  const lee = await signUp(t, "lee");
  const send = (text: string) => alex.as.mutation(api.messages.send, { peerId: lee.userId, text });
  expect(await errorCode(t.mutation(api.messages.send, { peerId: lee.userId, text: "Hi" }))).toBe("UNAUTHENTICATED");
  expect(await errorCode(send("\u200B"))).toBe("VALIDATION");
  expect(await errorCode(send("a".repeat(501)))).toBe("VALIDATION");
  expect(await errorCode(send("www.one www.two www.three www.four"))).toBe("SPAM");
  await send("Hello");
  await t.run((ctx) => ctx.db.patch("users", alex.userId, { status: "suspended" }));
  expect(await errorCode(send("Another message"))).toBe("ACCOUNT_SUSPENDED");
  expect(await errorCode(lee.as.mutation(api.messages.send, { peerId: alex.userId, text: "Reply" }))).toBe("NOT_FOUND");
  expect(await alex.as.query(api.messages.getThread, { peerFromUrl: lee.userId })).toMatchObject({ canSend: false });
  expect((await alex.as.query(api.messages.listInbox, { paginationOpts })).page).toHaveLength(1);
});

test("account deletion hides conversations immediately and drains history in batches", async () => {
  const t = setup();
  const alex = await signUp(t, "alex");
  const lee = await signUp(t, "lee");
  await alex.as.mutation(api.messages.send, { peerId: lee.userId, text: "Hello" });
  const { conversationId } = (await lee.as.query(api.messages.listInbox, { paginationOpts })).page[0]!;
  await t.run(async (ctx) => {
    for (let i = 0; i < DELETION_BATCH; i++) {
      await ctx.db.insert("messages", { conversationId, senderId: lee.userId, text: `Reply ${i + 1}` });
    }
    await ctx.db.patch("users", alex.userId, { status: "deleted" });
  });
  expect((await lee.as.query(api.messages.listInbox, { paginationOpts })).page).toEqual([]);
  expect((await lee.as.query(api.messages.listMessages, { conversationId, paginationOpts })).page).toEqual([]);
  expect(await t.run((ctx) => purgeAccountRows(ctx, alex.userId))).toBe(true);
  expect(await t.run((ctx) => ctx.db.get("conversations", conversationId))).not.toBeNull();
  expect(await t.run((ctx) => purgeAccountRows(ctx, alex.userId))).toBe(true);
  await t.run(async (ctx) => {
    expect(await ctx.db.get("conversations", conversationId)).toBeNull();
    expect(await ctx.db.query("messages").take(1)).toEqual([]);
    expect(await ctx.db.query("conversation_members").take(1)).toEqual([]);
  });
});
