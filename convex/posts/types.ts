import type { Id } from "../_generated/dataModel";
import type { PostStatus, PostType, PostVisibility, ReactionType } from "../lib/validators";
import type { ProfileView } from "../profiles/types";

/** One of a post's images. `url` is null when image storage isn't configured. */
export type PostMediaView = {
  assetId: Id<"media_assets">;
  url: string | null;
};

/**
 * A post as one viewer sees it. Only ever built for a viewer `canViewPost` allows, so
 * its image URLs (which carry the post's capability token) never reach anyone else.
 */
export type PostView = {
  postId: Id<"posts">;
  type: PostType;
  text: string | null;
  visibility: PostVisibility;
  status: PostStatus;
  createdAt: number;
  /** When the text last changed after posting; null when never. */
  editedAt: number | null;
  author: ProfileView;
  /** In display order. */
  media: PostMediaView[];
  /** Zeros until reactions, comments and reposts land (Tasks 11, 12). */
  counts: { reactions: number; comments: number; reposts: number };
  /** The viewer's reaction, when they have one (Task 11). */
  viewerReaction?: ReactionType;
  /** Whether the viewer saved it (Task 11). */
  bookmarked: boolean;
};
