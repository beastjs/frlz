import type { Id } from "../_generated/dataModel";
import type { ChatMode } from "../live/types";

/** One chat message as a viewer sees it. */
export type ChatMessageView = {
  messageId: Id<"live_stream_chat_messages">;
  userId: Id<"users">;
  username: string;
  avatarUrl: string | null;
  content: string;
  createdAt: number;
  /** Written by the broadcast's creator (a badge). */
  byCreator: boolean;
  /** Written by the viewer. */
  isOwn: boolean;
};

/**
 * Who the viewer is to this chat: the creator, one of the channel's moderators, anyone
 * else signed in, or signed out.
 */
export type ChatRole = "creator" | "moderator" | "viewer" | "signed_out";

/** chat.listRecent: the chat of a broadcast the viewer may watch. */
export type ChatView = {
  /** The newest messages (CHAT_RECENT_LIMIT at most), oldest first. */
  messages: ChatMessageView[];
  /** `ended` once the session is final: read-only. */
  state: "open" | "ended";
  mode: ChatMode;
  /** 0 when slow mode is off. */
  slowModeSeconds: number;
  role: ChatRole;
  /** The viewer follows the creator (followers-only chat). */
  follows: boolean;
  /** The viewer may remove messages (creator or moderator). */
  canRemove: boolean;
};
