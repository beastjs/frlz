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
  /**
   * `reactions` is the total of every type (reactions.summary splits it); `comments`
   * counts comments and replies that aren't deleted; `reposts` the live reposts. All
   * zeros on a repost (its `repostOf` has the original's).
   */
  counts: { reactions: number; comments: number; reposts: number };
  /** The viewer's reaction, when they have one (absent signed out). */
  viewerReaction?: ReactionType;
  /** Whether the viewer saved it (false signed out). */
  bookmarked: boolean;
  /** Whether the viewer reposted it, for the repost button's undo state (false signed out, and on a repost). */
  viewerReposted: boolean;
  /**
   * Present only on a repost (`author` is who reposted): the original as the viewer sees
   * it, or null ("Post unavailable") when it is deleted, removed, no longer public, or
   * hidden from the viewer. It never says which.
   */
  repostOf?: PostView | null;
};
