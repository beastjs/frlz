import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { action, env, internalMutation, internalQuery, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { CHAT_MESSAGE_MAX, chatContentProblem, cleanChatContent, hasVisibleText } from "./chat/rules";
import { getCurrentUser, requireSignedIn, requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { vLinkPreview } from "./lib/linkPreviews";
import { messageLinkPreview, scheduleMessagePreview } from "./lib/messageLinkPreviews";
import { enforceRateLimit } from "./lib/rateLimits";
import { enforceSpamCheck, SPAM_WINDOW_MS } from "./lib/spam";
import { isBlockedEither, isFollowing } from "./lib/visibility";
import { imageUrl } from "./media/assets";
import { chatImageStorage, queueChatImageDeletion } from "./media/r2";
import { IMAGE_CONTENT_TYPES } from "./media/rules";
import {
  cleanMessageFileName,
  MAX_MESSAGE_FILES,
  MAX_MESSAGE_FILE_BYTES,
  MESSAGE_ATTACHMENT_PATH,
  MESSAGE_FILE_CHUNK_BYTES,
  messageFileProblem,
  messageImageType,
  mightBeMessageImage,
} from "./messages/attachmentRules";
import { vReservedMessageFile, vStoredMessageFile } from "./messages/schema";
import { profileForUser } from "./profiles/view";

const vPeer = v.object({
  userId: v.id("users"),
  displayName: v.string(),
  username: v.string(),
  avatarUrl: v.union(v.string(), v.null()),
});

const vMessage = v.object({
  messageId: v.id("messages"),
  text: v.string(),
  linkPreview: v.optional(vLinkPreview),
  sentAt: v.number(),
  isMine: v.boolean(),
  attachments: v.array(v.object({ name: v.string(), size: v.number(), url: v.string(), isImage: v.boolean() })),
});

const vInboxRow = v.object({
  conversationId: v.id("conversations"),
  peer: vPeer,
  lastMessage: vMessage,
  unread: v.boolean(),
});

const emptyPage = { page: [], isDone: true, continueCursor: "" };
const messageFileInput = v.object({ name: v.string(), chunks: v.array(v.bytes()) });
const sendArgs = {
  peerId: v.id("users"),
  text: v.string(),
  attachments: v.optional(v.array(messageFileInput)),
};
const imageContentType = v.union(...IMAGE_CONTENT_TYPES.map((type) => v.literal(type)));
type StoredFile = Infer<typeof vStoredMessageFile>;
type ReservedFile = Infer<typeof vReservedMessageFile>;

function participantPair(a: Id<"users">, b: Id<"users">) {
  return a < b ? [a, b] as const : [b, a] as const;
}

function conversationFor(ctx: QueryCtx, a: Id<"users">, b: Id<"users">) {
  const [firstUserId, secondUserId] = participantPair(a, b);
  return ctx.db.query("conversations")
    .withIndex("by_firstUserId_and_secondUserId", (q) => q.eq("firstUserId", firstUserId).eq("secondUserId", secondUserId))
    .unique();
}

function membershipFor(ctx: QueryCtx, userId: Id<"users">, conversationId: Id<"conversations">) {
  return ctx.db.query("conversation_members")
    .withIndex("by_userId_and_conversationId", (q) => q.eq("userId", userId).eq("conversationId", conversationId))
    .unique();
}

function peerIdOf(conversation: Doc<"conversations">, viewerId: Id<"users">) {
  if (conversation.firstUserId === viewerId) return conversation.secondUserId;
  if (conversation.secondUserId === viewerId) return conversation.firstUserId;
  return null;
}

async function availablePeer(ctx: QueryCtx, viewerId: Id<"users">, peerId: Id<"users">) {
  if (viewerId === peerId) return null;
  const [peer, blocked] = await Promise.all([ctx.db.get("users", peerId), isBlockedEither(ctx, viewerId, peerId)]);
  return blocked || peer?.status === "deleted" ? null : peer;
}

async function peerView(ctx: QueryCtx, profile: Doc<"profiles">) {
  return {
    userId: profile.userId,
    displayName: profile.displayName,
    username: profile.username,
    avatarUrl: await imageUrl(ctx, profile.avatarAssetId),
  };
}

function messageView(message: Doc<"messages">, viewerId: Id<"users">) {
  return {
    messageId: message._id,
    text: message.text,
    ...(message.linkPreview === undefined ? {} : {
      linkPreview: messageLinkPreview({ kind: "direct", messageId: message._id }, message.linkPreview),
    }),
    sentAt: message._creationTime,
    isMine: message.senderId === viewerId,
    attachments: (message.attachments ?? []).map(({ name, size, isImage }, index) => ({
      name,
      size,
      isImage: isImage ?? mightBeMessageImage(name),
      url: `${env.CONVEX_SITE_URL}${MESSAGE_ATTACHMENT_PATH}?message=${message._id}&file=${index}`,
    })),
  };
}

export const listInbox = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(vInboxRow),
  handler: async (ctx, { paginationOpts }) => {
    const viewer = await getCurrentUser(ctx);
    if (viewer === null) return emptyPage;
    if (paginationOpts.numItems > 100) fail("VALIDATION", "Request up to 100 conversations at a time.");
    const result = await ctx.db.query("conversation_members")
      .withIndex("by_userId_and_lastMessageAt", (q) => q.eq("userId", viewer._id))
      .order("desc")
      .paginate(paginationOpts);

    const rows = await Promise.all(result.page.map(async (membership) => {
      const conversation = await ctx.db.get("conversations", membership.conversationId);
      if (conversation?.lastMessageId === undefined) return null;
      const peerId = peerIdOf(conversation, viewer._id);
      if (peerId === null || !await availablePeer(ctx, viewer._id, peerId)) return null;
      const [profile, message] = await Promise.all([
        profileForUser(ctx, peerId),
        ctx.db.get("messages", conversation.lastMessageId),
      ]);
      if (profile === null || message === null) return null;
      return {
        conversationId: conversation._id,
        peer: await peerView(ctx, profile),
        lastMessage: messageView(message, viewer._id),
        unread: membership.unread,
      };
    }));
    return { ...result, page: rows.filter((row) => row !== null) };
  },
});

export const getThread = query({
  // The raw URL parameter may be malformed. Normalize it before any document lookups.
  args: { peerFromUrl: v.string() },
  returns: v.union(v.null(), v.object({
    peer: vPeer,
    conversationId: v.union(v.id("conversations"), v.null()),
    canSend: v.boolean(),
    requiresFollow: v.boolean(),
    unread: v.boolean(),
  })),
  handler: async (ctx, { peerFromUrl }) => {
    const viewer = await getCurrentUser(ctx);
    const peerId = ctx.db.normalizeId("users", peerFromUrl);
    if (viewer === null || peerId === null) return null;
    const peer = await availablePeer(ctx, viewer._id, peerId);
    if (peer === null) return null;
    const [profile, conversation, follows] = await Promise.all([
      profileForUser(ctx, peerId),
      conversationFor(ctx, viewer._id, peerId),
      isFollowing(ctx, viewer._id, peerId),
    ]);
    if (profile === null) return null;
    const conversationId = conversation?.lastMessageId === undefined ? null : conversation._id;
    const member = conversationId === null ? null : await membershipFor(ctx, viewer._id, conversationId);
    const accountsActive = viewer.status === "active" && peer.status === "active";
    return {
      peer: await peerView(ctx, profile),
      conversationId,
      canSend: accountsActive && follows,
      requiresFollow: accountsActive && !follows,
      unread: member?.unread ?? false,
    };
  },
});

export const listMessages = query({
  args: { conversationId: v.id("conversations"), paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(vMessage),
  handler: async (ctx, { conversationId, paginationOpts }) => {
    const viewer = await getCurrentUser(ctx);
    if (viewer === null) return emptyPage;
    const conversation = await ctx.db.get("conversations", conversationId);
    const peerId = conversation === null ? null : peerIdOf(conversation, viewer._id);
    if (peerId === null || !await availablePeer(ctx, viewer._id, peerId)) return emptyPage;
    if (paginationOpts.numItems > 100) fail("VALIDATION", "Request up to 100 messages at a time.");
    const result = await ctx.db.query("messages")
      .withIndex("by_conversationId", (q) => q.eq("conversationId", conversationId))
      .order("desc")
      .paginate(paginationOpts);
    return { ...result, page: result.page.map((message) => messageView(message, viewer._id)) };
  },
});

async function prepareFiles(attachments: Infer<typeof messageFileInput>[]) {
  if (attachments.length > MAX_MESSAGE_FILES) return fail("VALIDATION", `Attach up to ${MAX_MESSAGE_FILES} files per message.`);
  const files = attachments.map(({ name, chunks }) => {
    const cleanedName = cleanMessageFileName(name);
    if (name.length > 512 || cleanedName === "" || cleanedName === "." || cleanedName === "..") {
      return fail("VALIDATION", "Choose a file with a valid name.");
    }
    if (chunks.length > MAX_MESSAGE_FILE_BYTES / MESSAGE_FILE_CHUNK_BYTES
      || chunks.some((chunk) => chunk.byteLength === 0 || chunk.byteLength > MESSAGE_FILE_CHUNK_BYTES)) {
      return fail("VALIDATION", "This file couldn't be read. Choose it again and retry.");
    }
    return { name: cleanedName, chunks, size: chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0) };
  });
  const problem = messageFileProblem(files);
  if (problem !== null) return fail("VALIDATION", problem);
  return Promise.all(files.map(async ({ chunks, ...file }) => ({
    ...file, chunks, imageType: await messageImageType(new Blob(chunks)),
  })));
}

function prepareText(text: string, hasFiles: boolean) {
  if (text.length > CHAT_MESSAGE_MAX * 4) return fail("VALIDATION", "This message is too long.");
  const cleaned = cleanChatContent(text);
  const content = hasVisibleText(cleaned) ? cleaned : "";
  const problem = chatContentProblem(content);
  if (problem !== null && (!hasFiles || content !== "")) return fail("VALIDATION", problem);
  return content;
}

async function requireSendAccess(ctx: MutationCtx, peerId: Id<"users">) {
  const sender = await requireUser(ctx);
  const peer = await availablePeer(ctx, sender._id, peerId);
  if (peer?.status !== "active") return fail("NOT_FOUND", "This conversation is unavailable.");
  const [senderProfile, peerProfile, conversation, follows] = await Promise.all([
    profileForUser(ctx, sender._id), profileForUser(ctx, peerId), conversationFor(ctx, sender._id, peerId),
    isFollowing(ctx, sender._id, peerId),
  ]);
  if (senderProfile === null) return fail("FORBIDDEN", "Choose a username before sending messages.");
  if (peerProfile === null) return fail("NOT_FOUND", "This conversation is unavailable.");
  // Existing conversations remain readable, but sending always requires an active follow.
  // This runs on text/file sends and both reservation and commit of image uploads.
  if (!follows) return fail("FORBIDDEN", "Follow this account before sending a message.");
  return { senderId: sender._id, conversation };
}

function checkSpam(ctx: MutationCtx, senderId: Id<"users">, content: string) {
  return enforceSpamCheck(content, ctx.db.query("messages")
    .withIndex("by_senderId", (q) => q.eq("senderId", senderId).gte("_creationTime", Date.now() - SPAM_WINDOW_MS))
    .order("desc"), (message) => message.text);
}

function createConversation(ctx: MutationCtx, senderId: Id<"users">, peerId: Id<"users">) {
  const [firstUserId, secondUserId] = participantPair(senderId, peerId);
  return ctx.db.insert("conversations", { firstUserId, secondUserId });
}

async function publishMessage(
  ctx: MutationCtx, conversationId: Id<"conversations">, senderId: Id<"users">,
  peerId: Id<"users">, text: string, attachments: StoredFile[],
) {
  const messageId = await ctx.db.insert("messages", {
    conversationId, senderId, text, ...(attachments.length > 0 ? { attachments } : {}),
  });
  const lastMessageAt = Date.now();
  await ctx.db.patch("conversations", conversationId, { lastMessageId: messageId });
  for (const userId of [senderId, peerId]) {
    const membership = await membershipFor(ctx, userId, conversationId);
    const unread = userId === peerId || (membership?.unread ?? false);
    if (membership === null) {
      await ctx.db.insert("conversation_members", { userId, conversationId, lastMessageAt, unread });
    } else {
      await ctx.db.patch("conversation_members", membership._id, { lastMessageAt, unread });
    }
  }
  await scheduleMessagePreview(ctx, { kind: "direct", messageId }, senderId, text);
  return messageId;
}

async function storeDocument(ctx: MutationCtx, name: string, size: number, chunks: ArrayBuffer[]): Promise<StoredFile> {
  const storageId = await ctx.storage.store(new Blob(chunks, { type: "application/octet-stream" }));
  return { storageId, name, size, isImage: false };
}

export const send = mutation({
  args: sendArgs,
  returns: v.id("messages"),
  handler: async (ctx, { peerId, text, attachments = [] }) => {
    const { senderId, conversation } = await requireSendAccess(ctx, peerId);
    const files = await prepareFiles(attachments);
    if (files.some((file) => file.imageType !== null)) return fail("VALIDATION", "Refresh Super Crush to send photos.");
    const content = prepareText(text, files.length > 0);
    await enforceRateLimit(ctx, "directMessage", senderId);
    if (files.length > 0) await enforceRateLimit(ctx, "directMessageFiles", senderId);
    await checkSpam(ctx, senderId, content);
    const conversationId = conversation?._id ?? await createConversation(ctx, senderId, peerId);
    const stored = await Promise.all(files.map(({ name, size, chunks }) => storeDocument(ctx, name, size, chunks)));
    return publishMessage(ctx, conversationId, senderId, peerId, content, stored);
  },
});

export const reserveImageUpload = internalMutation({
  args: {
    peerId: v.id("users"), text: v.string(),
    files: v.array(v.object({ name: v.string(), size: v.number(), imageType: v.union(imageContentType, v.null()) })),
  },
  returns: v.object({ uploadId: v.id("message_image_uploads"), files: v.array(vReservedMessageFile) }),
  handler: async (ctx, { peerId, text, files }) => {
    const { senderId, conversation } = await requireSendAccess(ctx, peerId);
    await enforceRateLimit(ctx, "directMessage", senderId);
    await enforceRateLimit(ctx, "directMessageFiles", senderId);
    await checkSpam(ctx, senderId, text);
    const conversationId = conversation?._id ?? await createConversation(ctx, senderId, peerId);
    const reservedFiles: ReservedFile[] = files.map(({ name, size, imageType }) => imageType === null
      ? { name, size }
      : { name, size, isImage: true, r2Key: `chat/${conversationId}/${crypto.randomUUID()}.${imageType.slice(6)}` });
    const uploadId = await ctx.db.insert("message_image_uploads", { conversationId, ownerId: senderId, files: reservedFiles });
    // Even an interrupted action leaves a durable record of every key that might have been written.
    await ctx.scheduler.runAfter(60 * 60_000, internal.messages.discardImageUpload, { uploadId });
    return { uploadId, files: reservedFiles };
  },
});

export const commitImageUpload = internalMutation({
  args: { peerId: v.id("users"), text: v.string(), uploadId: v.id("message_image_uploads"), documents: v.array(v.array(v.bytes())) },
  returns: v.id("messages"),
  handler: async (ctx, { peerId, text, uploadId, documents }) => {
    const { senderId, conversation } = await requireSendAccess(ctx, peerId);
    const upload = await ctx.db.get("message_image_uploads", uploadId);
    if (!upload || upload.ownerId !== senderId || upload.conversationId !== conversation?._id) return fail("NOT_FOUND");
    await checkSpam(ctx, senderId, text);
    let documentIndex = 0;
    const stored: StoredFile[] = [];
    for (const file of upload.files) {
      stored.push("r2Key" in file ? file : await storeDocument(ctx, file.name, file.size, documents[documentIndex++]));
    }
    const messageId = await publishMessage(ctx, upload.conversationId, senderId, peerId, text, stored);
    await ctx.db.delete("message_image_uploads", uploadId);
    return messageId;
  },
});

export const discardImageUpload = internalMutation({
  args: { uploadId: v.id("message_image_uploads") },
  returns: v.null(),
  handler: async (ctx, { uploadId }) => {
    const upload = await ctx.db.get("message_image_uploads", uploadId);
    if (!upload) return null;
    for (const file of upload.files) if ("r2Key" in file) await queueChatImageDeletion(ctx, file.r2Key);
    await ctx.db.delete("message_image_uploads", uploadId);
    const conversation = await ctx.db.get("conversations", upload.conversationId);
    if (conversation && conversation.lastMessageId === undefined && !await ctx.db.query("message_image_uploads")
      .withIndex("by_conversationId", (q) => q.eq("conversationId", conversation._id)).first()) {
      await ctx.db.delete("conversations", conversation._id);
    }
    return null;
  },
});

export const sendWithImages = action({
  args: sendArgs,
  returns: v.id("messages"),
  handler: async (ctx, { peerId, text, attachments = [] }): Promise<Id<"messages">> => {
    if (await ctx.auth.getUserIdentity() === null) return fail("UNAUTHENTICATED");
    const files = await prepareFiles(attachments);
    if (!files.some((file) => file.imageType !== null)) return fail("VALIDATION", "Choose a photo to send.");
    const content = prepareText(text, true);
    const reservation: { uploadId: Id<"message_image_uploads">; files: ReservedFile[] } = await ctx.runMutation(
      internal.messages.reserveImageUpload,
      { peerId, text: content, files: files.map(({ name, size, imageType }) => ({ name, size, imageType })) },
    );
    try {
      const documents: ArrayBuffer[][] = [];
      for (const [index, { chunks, imageType }] of files.entries()) {
        const reserved = reservation.files[index];
        if (imageType !== null && "r2Key" in reserved) await chatImageStorage.put(reserved.r2Key, new Blob(chunks), imageType);
        else documents.push(chunks);
      }
      return await ctx.runMutation(internal.messages.commitImageUpload, {
        peerId, text: content, uploadId: reservation.uploadId, documents,
      });
    } catch (error) {
      // Scheduled cleanup remains in place if this immediate cleanup also fails.
      await ctx.runMutation(internal.messages.discardImageUpload, { uploadId: reservation.uploadId }).catch(() => {});
      throw error;
    }
  },
});

async function readableMessage(ctx: QueryCtx, messageFromUrl: string): Promise<Doc<"messages"> | null> {
  const viewer = await getCurrentUser(ctx);
  const messageId = ctx.db.normalizeId("messages", messageFromUrl);
  if (viewer === null || messageId === null) return null;
  const message = await ctx.db.get("messages", messageId);
  if (message === null) return null;
  const conversation = await ctx.db.get("conversations", message.conversationId);
  const peerId = conversation === null ? null : peerIdOf(conversation, viewer._id);
  return peerId !== null && await availablePeer(ctx, viewer._id, peerId) ? message : null;
}

export const attachmentLocation = internalQuery({
  args: { messageFromUrl: v.string(), file: v.number() },
  returns: v.union(vStoredMessageFile, v.null()),
  handler: async (ctx, { messageFromUrl, file }) => {
    if (!Number.isInteger(file) || file < 0) return null;
    return (await readableMessage(ctx, messageFromUrl))?.attachments?.[file] ?? null;
  },
});

export const linkPreviewImage = internalQuery({
  args: { messageFromUrl: v.string() },
  returns: v.union(v.id("_storage"), v.null()),
  handler: async (ctx, { messageFromUrl }) =>
    (await readableMessage(ctx, messageFromUrl))?.linkPreview?.imageId ?? null,
});

export const markRead = mutation({
  args: { conversationId: v.id("conversations"), through: v.id("messages") },
  returns: v.null(),
  handler: async (ctx, { conversationId, through }) => {
    const viewer = await requireSignedIn(ctx);
    const conversation = await ctx.db.get("conversations", conversationId);
    if (conversation?.lastMessageId !== through) return null;
    const peerId = peerIdOf(conversation, viewer._id);
    if (peerId === null || !await availablePeer(ctx, viewer._id, peerId)) return null;
    const membership = await membershipFor(ctx, viewer._id, conversationId);
    if (membership?.unread) await ctx.db.patch("conversation_members", membership._id, { unread: false });
    return null;
  },
});
