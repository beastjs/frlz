import { afterEach, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import * as r2 from "../media/r2";
import { errorCode, setup, signUp } from "../test/helpers.testing";
import { DELETION_BATCH, purgeAccountRows } from "../users/deletionRows";
import { MAX_MESSAGE_FILES, MAX_MESSAGE_FILE_BYTES, MESSAGE_ATTACHMENT_PATH, MESSAGE_FILE_CHUNK_BYTES } from "./attachmentRules";

const paginationOpts = { cursor: null, numItems: 20 };
afterEach(() => vi.restoreAllMocks());

test("two participants share one private conversation and can page through real messages", async () => {
  const t = setup();
  const alex = await signUp(t, "alex");
  const lee = await signUp(t, "lee");
  await alex.as.mutation(api.follows.follow, { userId: lee.userId });
  await lee.as.mutation(api.follows.follow, { userId: alex.userId });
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

test("a public account must be followed, even to reply or to send after unfollowing", async () => {
  const t = setup();
  const alex = await signUp(t, "alex");
  const lee = await signUp(t, "lee");
  const send = (text: string) => alex.as.mutation(api.messages.send, { peerId: lee.userId, text });
  const thread = () => alex.as.query(api.messages.getThread, { peerFromUrl: lee.userId });
  const reply = () => lee.as.mutation(api.messages.send, { peerId: alex.userId, text: "Hi Alex!" });
  expect(await thread()).toMatchObject({ canSend: false, requiresFollow: true, conversationId: null });
  expect(await errorCode(send("Hello Lee"))).toBe("FORBIDDEN");
  // A one-way incoming follow does not grant Alex permission.
  await lee.as.mutation(api.follows.follow, { userId: alex.userId });
  expect(await errorCode(send("Hello Lee"))).toBe("FORBIDDEN");
  await lee.as.mutation(api.follows.unfollow, { userId: alex.userId });
  await alex.as.mutation(api.follows.follow, { userId: lee.userId });
  expect(await thread()).toMatchObject({ canSend: true, requiresFollow: false });
  await send("Hello Lee");
  expect(await errorCode(reply())).toBe("FORBIDDEN");
  await lee.as.mutation(api.follows.follow, { userId: alex.userId });
  await reply();
  const { conversationId } = (await thread())!;
  await alex.as.mutation(api.follows.unfollow, { userId: lee.userId });
  expect(await thread()).toMatchObject({ canSend: false, requiresFollow: true, conversationId });
  expect(await errorCode(send("After unfollowing"))).toBe("FORBIDDEN");
  expect((await alex.as.query(api.messages.listMessages, { conversationId: conversationId!, paginationOpts })).page).toHaveLength(2);
  expect((await alex.as.query(api.messages.listInbox, { paginationOpts })).page).toHaveLength(1);
  await alex.as.mutation(api.follows.follow, { userId: lee.userId });
  await send("Followed again");
});

test("concurrent first sends create one conversation and both recipients keep their unread state", async () => {
  const t = setup();
  const alex = await signUp(t, "alex");
  const lee = await signUp(t, "lee");
  await alex.as.mutation(api.follows.follow, { userId: lee.userId });
  await lee.as.mutation(api.follows.follow, { userId: alex.userId });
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

test("a direct message preview and its image are available only to the conversation participants", async () => {
  vi.useFakeTimers();
  try {
    const t = setup();
    const alex = await signUp(t, "alex");
    const lee = await signUp(t, "lee");
    await alex.as.mutation(api.follows.follow, { userId: lee.userId });
    const stranger = await signUp(t, "stranger", { role: "admin" });
    const href = "https://example.com/article";
    const messageId = await alex.as.mutation(api.messages.send, { peerId: lee.userId, text: `Read ${href}, then https://example.org.` });
    const target = { kind: "direct" as const, messageId };
    expect(await t.query(internal.lib.messageLinkPreviews.shouldFetch, { target, href })).toBe(true);
    expect(await t.query(internal.lib.messageLinkPreviews.shouldFetch, { target, href: "https://example.org/" })).toBe(false);

    const imageId = await t.run((ctx) => ctx.storage.store(new Blob(["GIF89a"], { type: "image/gif" })));
    await t.mutation(internal.lib.messageLinkPreviews.save, { target, preview: { href, title: "Article", imageId } });
    const { conversationId } = (await lee.as.query(api.messages.getThread, { peerFromUrl: alex.userId }))!;
    const args = { conversationId: conversationId!, paginationOpts };
    const path = `${MESSAGE_ATTACHMENT_PATH}?message=${messageId}&link=direct`;
    const page = await lee.as.query(api.messages.listMessages, args);
    expect(page.page[0]?.linkPreview).toEqual({ href, title: "Article", imageUrl: expect.stringContaining(path) });
    expect((await stranger.as.query(api.messages.listMessages, args)).page).toEqual([]);
    expect((await stranger.as.fetch(path)).status).toBe(404);
    expect((await t.fetch(path)).status).toBe(404);
    const image = await lee.as.fetch(path);
    expect(image.status).toBe(200);
    expect(image.headers.get("cache-control")).toBe("no-store");
    expect(image.headers.get("content-type")).toBe("image/gif");

    await lee.as.mutation(api.blocks.block, { userId: alex.userId });
    expect((await alex.as.fetch(path)).status).toBe(404);
    expect((await lee.as.fetch(path)).status).toBe(404);
    await t.run((ctx) => purgeAccountRows(ctx, alex.userId));
    expect(await t.run((ctx) => ctx.db.system.get("_storage", imageId))).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

test("a stale read marker cannot clear a later message", async () => {
  const t = setup();
  const alex = await signUp(t, "alex");
  const lee = await signUp(t, "lee");
  await alex.as.mutation(api.follows.follow, { userId: lee.userId });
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

test("private profiles require an approved follow to send, unfollow keeps history, and a block closes both directions", async () => {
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
  expect(await getThread()).toMatchObject({ canSend: false, requiresFollow: true, conversationId });
  expect(await errorCode(sendToLee())).toBe("FORBIDDEN");
  expect((await alex.as.query(api.messages.listMessages, { conversationId, paginationOpts })).page).toHaveLength(1);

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
  await alex.as.mutation(api.follows.follow, { userId: lee.userId });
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

test("files can be sent without a caption and download access follows the conversation", async () => {
  const t = setup();
  const alex = await signUp(t, "alex");
  const lee = await signUp(t, "lee");
  await alex.as.mutation(api.follows.follow, { userId: lee.userId });
  const stranger = await signUp(t, "stranger");
  const { buffer: first } = new TextEncoder().encode("first ");
  const { buffer: second } = new TextEncoder().encode("file");
  const messageId = await alex.as.mutation(api.messages.send, {
    peerId: lee.userId,
    text: "   ",
    attachments: [{ name: "notes.txt", chunks: [first, second] }, { name: "another.txt", chunks: [second] }],
  });
  const { page } = await lee.as.query(api.messages.listInbox, { paginationOpts });
  expect(page[0]!.lastMessage).toMatchObject({
    text: "", messageId, attachments: [{ name: "notes.txt", size: 10 }, { name: "another.txt", size: 4 }],
  });
  const path = `${MESSAGE_ATTACHMENT_PATH}?message=${messageId}&file=0`;
  expect(page[0]!.lastMessage.attachments[0]!.url).toContain(path);
  expect(page[0]!.lastMessage.attachments[0]).not.toHaveProperty("storageId");

  for (const participant of [alex, lee]) {
    const result = await participant.as.fetch(path);
    expect(result.status).toBe(200);
    expect(result.headers.get("content-disposition")).toBe("attachment");
    expect(result.headers.get("content-type")).toBe("application/octet-stream");
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(await result.text()).toBe("first file");
  }
  const preflight = await t.fetch(MESSAGE_ATTACHMENT_PATH, { method: "OPTIONS" });
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get("access-control-allow-headers")).toBe("Authorization");
  expect((await t.fetch(path)).status).toBe(404);
  expect((await stranger.as.fetch(path)).status).toBe(404);
  expect((await lee.as.fetch(path.replace("file=0", "file=8"))).status).toBe(404);
  expect((await lee.as.fetch(path.replace("file=0", "file="))).status).toBe(404);
  await lee.as.mutation(api.blocks.block, { userId: alex.userId });
  expect((await alex.as.fetch(path)).status).toBe(404);
  expect((await lee.as.fetch(path)).status).toBe(404);
});

test("invalid attachments leave no files or messages behind", async () => {
  const t = setup();
  const alex = await signUp(t, "alex");
  const lee = await signUp(t, "lee");
  await alex.as.mutation(api.follows.follow, { userId: lee.userId });
  const file = { name: "notes.txt", chunks: [new ArrayBuffer(1)] };
  const send = (attachments: (typeof file)[]) => alex.as.mutation(api.messages.send, { peerId: lee.userId, text: "Caption", attachments });
  expect(await errorCode(send([file, { ...file, chunks: [] }]))).toBe("VALIDATION");
  expect(await errorCode(send([file, { ...file, name: "  " }]))).toBe("VALIDATION");
  expect(await errorCode(send([{ ...file, chunks: [new ArrayBuffer(MESSAGE_FILE_CHUNK_BYTES + 1)] }]))).toBe("VALIDATION");
  expect(await errorCode(send(Array.from({ length: MAX_MESSAGE_FILES + 1 }, () => file)))).toBe("VALIDATION");
  const chunk = new ArrayBuffer(MESSAGE_FILE_CHUNK_BYTES);
  const largeFile = { ...file, chunks: Array.from({ length: MAX_MESSAGE_FILE_BYTES / MESSAGE_FILE_CHUNK_BYTES }, () => chunk) };
  expect(await errorCode(send([largeFile, file]))).toBe("VALIDATION");
  const path = await t.run(async (ctx) => ({
    storedFiles: await ctx.db.system.query("_storage").take(1),
    messages: await ctx.db.query("messages").take(1),
  }));
  expect(path).toEqual({ storedFiles: [], messages: [] });
});

test("private image previews use file bytes and support existing image attachments", async () => {
  const t = setup();
  const alex = await signUp(t, "alex");
  const lee = await signUp(t, "lee");
  await alex.as.mutation(api.follows.follow, { userId: lee.userId });
  const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXFcAAAAASUVORK5CYII="), (byte) => byte.charCodeAt(0));
  const disguised = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>");
  const put = vi.spyOn(r2.chatImageStorage, "put").mockResolvedValue();
  const read = vi.spyOn(r2.chatImageStorage, "read").mockResolvedValue(new Blob([png], { type: "image/png" }));
  const messageId = await alex.as.action(api.messages.sendWithImages, {
    peerId: lee.userId,
    text: "Photo",
    attachments: [{ name: "photo.bin", chunks: [png.buffer] }, { name: "document.png", chunks: [disguised.buffer] }],
  });
  const getFiles = async () => (await lee.as.query(api.messages.listInbox, { paginationOpts })).page[0]!.lastMessage.attachments;
  expect((await getFiles()).map((file) => file.isImage)).toEqual([true, false]);
  expect((await getFiles())[0]).not.toHaveProperty("r2Key");
  const { conversationId } = (await lee.as.query(api.messages.listInbox, { paginationOpts })).page[0]!;
  const key = put.mock.calls[0][0];
  expect(put).toHaveBeenCalledTimes(1);
  expect(key).toMatch(new RegExp(`^chat/${conversationId}/[0-9a-f-]+\\.png$`));
  expect(put.mock.calls[0][2]).toBe("image/png");
  const path = `${MESSAGE_ATTACHMENT_PATH}?message=${messageId}&file=0`;
  const preview = await lee.as.fetch(`${path}&preview=1`);
  expect(preview.status).toBe(200);
  expect(preview.headers.get("content-type")).toBe("image/png");
  expect(preview.headers.get("content-disposition")).toBe("inline");
  expect(new Uint8Array(await preview.arrayBuffer())).toEqual(png);
  expect((await lee.as.fetch(path)).headers.get("content-disposition")).toBe("attachment");
  expect((await lee.as.fetch(`${path.replace("file=0", "file=1")}&preview=1`)).status).toBe(415);
  expect((await t.fetch(`${path}&preview=1`)).status).toBe(404);
  expect(read.mock.calls).toEqual([[key], [key]]);

  await t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob([png]));
    await ctx.db.patch("messages", messageId, { attachments: [{ name: "old-photo.PNG", size: png.byteLength, storageId }] });
  });
  expect((await getFiles())[0]).toMatchObject({ isImage: true, name: "old-photo.PNG" });
  expect((await lee.as.fetch(`${path}&preview=1`)).status).toBe(200);
  await lee.as.mutation(api.blocks.block, { userId: alex.userId });
  expect((await alex.as.fetch(`${path}&preview=1`)).status).toBe(404);
});

test("unfollowing during an image upload prevents publication; no-follow sends cannot reserve storage", async () => {
  const t = setup();
  const alex = await signUp(t, "alex");
  const lee = await signUp(t, "lee");
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const deleteImage = vi.spyOn(r2, "queueChatImageDeletion").mockResolvedValue();
  const put = vi.spyOn(r2.chatImageStorage, "put").mockImplementation(async () => {
    await alex.as.mutation(api.follows.unfollow, { userId: lee.userId });
  });
  const send = () => alex.as.action(api.messages.sendWithImages, {
    peerId: lee.userId, text: "", attachments: [{ name: "photo.png", chunks: [png.buffer] }],
  });
  expect(await errorCode(send())).toBe("FORBIDDEN");
  expect(put).not.toHaveBeenCalled();
  await alex.as.mutation(api.follows.follow, { userId: lee.userId });
  expect(await errorCode(send())).toBe("FORBIDDEN");
  expect(deleteImage.mock.calls.map(([, key]) => key)).toEqual([put.mock.calls[0][0]]);
  expect(await t.run((ctx) => ctx.db.query("messages").take(1))).toEqual([]);
  expect(await t.run((ctx) => ctx.db.query("message_image_uploads").take(1))).toEqual([]);
  expect(await t.run((ctx) => ctx.db.query("conversations").take(1))).toEqual([]);
});

test("blocking during an R2 upload prevents publication and discards the reserved image", async () => {
  const t = setup();
  const alex = await signUp(t, "alex");
  const lee = await signUp(t, "lee");
  await alex.as.mutation(api.follows.follow, { userId: lee.userId });
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const deleteImage = vi.spyOn(r2, "queueChatImageDeletion").mockResolvedValue();
  const put = vi.spyOn(r2.chatImageStorage, "put").mockImplementation(async () => {
    const draftThread = await lee.as.query(api.messages.getThread, { peerFromUrl: alex.userId });
    expect(draftThread?.conversationId).toBeNull();
    await lee.as.mutation(api.blocks.block, { userId: alex.userId });
  });
  const send = alex.as.action(api.messages.sendWithImages, {
    peerId: lee.userId, text: "", attachments: [{ name: "photo.png", chunks: [png.buffer] }],
  });
  expect(await errorCode(send)).toBe("NOT_FOUND");
  expect(deleteImage.mock.calls.map(([, key]) => key)).toEqual([put.mock.calls[0][0]]);
  expect(await t.run((ctx) => ctx.db.query("messages").take(1))).toEqual([]);
  expect(await t.run((ctx) => ctx.db.query("conversations").take(1))).toEqual([]);
  expect(await t.run((ctx) => ctx.db.query("message_image_uploads").take(1))).toEqual([]);
});

test("account deletion hides conversations immediately and drains history in batches", async () => {
  const t = setup();
  const alex = await signUp(t, "alex");
  const lee = await signUp(t, "lee");
  await alex.as.mutation(api.follows.follow, { userId: lee.userId });
  const messageId = await alex.as.mutation(api.messages.send, {
    peerId: lee.userId, text: "Hello", attachments: [{ name: "notes.txt", chunks: [new ArrayBuffer(1)] }],
  });
  const storageId = await t.run(async (ctx) => {
    const file = (await ctx.db.get("messages", messageId))!.attachments![0]!;
    if (!("storageId" in file)) throw new Error("Expected a Convex file.");
    return file.storageId;
  });
  const { conversationId } = (await lee.as.query(api.messages.listInbox, { paginationOpts })).page[0]!;
  await t.run(async (ctx) => {
    for (let i = 0; i < DELETION_BATCH; i++) {
      await ctx.db.insert("messages", { conversationId, senderId: lee.userId, text: `Reply ${i + 1}` });
    }
    await ctx.db.patch("users", alex.userId, { status: "deleted" });
  });
  expect((await lee.as.query(api.messages.listInbox, { paginationOpts })).page).toEqual([]);
  expect((await lee.as.query(api.messages.listMessages, { conversationId, paginationOpts })).page).toEqual([]);
  expect((await lee.as.fetch(`${MESSAGE_ATTACHMENT_PATH}?message=${messageId}&file=0`)).status).toBe(404);
  expect(await t.run((ctx) => purgeAccountRows(ctx, alex.userId))).toBe(true);
  expect(await t.run((ctx) => ctx.db.get("conversations", conversationId))).not.toBeNull();
  expect(await t.run((ctx) => purgeAccountRows(ctx, alex.userId))).toBe(true);
  await t.run(async (ctx) => {
    expect(await ctx.db.get("conversations", conversationId)).toBeNull();
    expect(await ctx.db.query("messages").take(1)).toEqual([]);
    expect(await ctx.db.query("conversation_members").take(1)).toEqual([]);
    expect(await ctx.db.system.get("_storage", storageId)).toBeNull();
  });
});
