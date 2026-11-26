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
  /** `reactions` is the total of every type (reactions.summary splits it). Comments and reposts are zeros until Task 12. */
  counts: { reactions: number; comments: number; reposts: number };
  /** The viewer's reaction, when they have one (absent signed out). */
  viewerReaction?: ReactionType;
  /** Whether the viewer saved it (false signed out). */
  bookmarked: boolean;
};
