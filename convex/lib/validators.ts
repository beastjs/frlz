import { type Infer, v } from "convex/values";

export const vLiveStatus = v.union(
  v.literal("waiting"),
  v.literal("connecting"),
  v.literal("live"),
  v.literal("reconnecting"),
  v.literal("ended"),
  v.literal("failed"),
);
export type LiveStatus = Infer<typeof vLiveStatus>;

export const vReactionType = v.union(
  v.literal("like"),
  v.literal("love"),
  v.literal("laugh"),
  v.literal("fire"),
  v.literal("clap"),
  v.literal("wow"),
);
export type ReactionType = Infer<typeof vReactionType>;

export const vLiveReactionType = v.union(
  v.literal("love"),
  v.literal("fire"),
  v.literal("clap"),
);
export type LiveReactionType = Infer<typeof vLiveReactionType>;

export const vPostType = v.union(
  v.literal("text"),
  v.literal("image"),
  v.literal("video"),
  v.literal("carousel"),
  v.literal("live_announcement"),
  v.literal("replay"),
);
export type PostType = Infer<typeof vPostType>;

export const vVisibility = v.union(
  v.literal("public"),
  v.literal("followers"),
  v.literal("private"),
);
export type PostVisibility = Infer<typeof vVisibility>;

/** A post's lifecycle (Task 9). Only `published` posts follow the visibility rules. */
export const vPostStatus = v.union(
  v.literal("published"),
  v.literal("processing"),
  v.literal("removed"),
  v.literal("failed"),
);
export type PostStatus = Infer<typeof vPostStatus>;

/**
 * What a notification is about (Task 20). Any of the six post reactions is a `like`
 * (pre-flight M16); a reply to your comment is a `comment`; `post_share` is an "Only you"
 * post shared with you. `live_reminder` and
 * `message` (PLAN §12) come after the MVP.
 */
export const vNotificationType = v.union(
  v.literal("follow"),
  v.literal("follow_request"),
  v.literal("follow_accepted"),
  v.literal("like"),
  v.literal("comment"),
  v.literal("mention"),
  v.literal("repost"),
  v.literal("live_started"),
  v.literal("post_share"),
);
export type NotificationType = Infer<typeof vNotificationType>;

/** Every NotificationType, in the order the settings page lists them. */
export const NOTIFICATION_TYPES: readonly NotificationType[] = [
  "follow",
  "follow_request",
  "follow_accepted",
  "like",
  "comment",
  "mention",
  "repost",
  "live_started",
  "post_share",
];
