import type { Id } from "../_generated/dataModel";
import type { NotificationType } from "../lib/validators";
import type { ProfileView } from "../profiles/types";
import type { ChannelSettings } from "./preferences";

/** One notification as its recipient sees it (notifications.list). */
export type NotificationView = {
  notificationId: Id<"notifications">;
  type: NotificationType;
  createdAt: number;
  /** When it was marked read; null while unread. */
  readAt: number | null;
  /** Who did it, as the recipient sees them now. */
  actor: ProfileView;
  /** The post it is about: the liked, reposted or commented post, or the one that mentions you. */
  postId: Id<"posts"> | null;
  /** The comment, for a comment, a reply or a mention in a comment. */
  commentId: Id<"comments"> | null;
  sessionId: Id<"live_stream_sessions"> | null;
  /** A `comment` that replies to the recipient's comment, rather than one on their post. */
  reply: boolean;
  /** A short piece of what it is about: the comment, the post's text or the broadcast's title. */
  snippet: string | null;
};

/** One row of the settings matrix (notifications.getPreferences). */
export type NotificationPreference = { type: NotificationType } & ChannelSettings;
