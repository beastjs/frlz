import type { Id } from "../_generated/dataModel";
import type { LinkPreview } from "../lib/linkPreviews";
import type { ChatMode } from "../live/types";

/** One chat message as a viewer sees it. */
export type ChatMessageView = {
  messageId: Id<"live_stream_chat_messages">;
  userId: Id<"users">;
  username: string;
  avatarUrl: string | null;
  content: string;
  linkPreview?: LinkPreview;
  createdAt: number;
  /** Written by the broadcast's creator (a badge). */
  byCreator: boolean;
  /** Written by one of the channel's moderators (a badge; moderators are public). */
  authorIsModerator: boolean;
  /** Written by the viewer. */
  isOwn: boolean;
  /**
   * The viewer may remove it, time out or ban its author (moderation/rules.ts
   * `canTarget`): false for anyone who can't moderate, and never says why.
   */
  moderatable: boolean;
  /**
   * The viewer may remove it: their own message (deleting it isn't moderation), any
   * message for an admin, else `moderatable`.
   */
  removable: boolean;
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
  /** The viewer is one of the channel's moderators (`role: "moderator"`). */
  isModerator: boolean;
  /** The viewer may moderate this chat: the creator, a moderator or an admin (the menu and settings). */
  canModerate: boolean;
  /**
   * The viewer's own timeout in this broadcast ends then (ms), else null. It can be just
   * past for a moment before the row is deleted: compare with the clock.
   */
  timedOutUntil: number | null;
};
