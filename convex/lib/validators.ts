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
