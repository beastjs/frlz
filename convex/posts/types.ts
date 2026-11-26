import type { Id } from "../_generated/dataModel";
import type { LiveStatus, PostStatus, PostType, PostVisibility, ReactionType } from "../lib/validators";
import type { ReplayStatus } from "../live/schema";
import type { ProfileView } from "../profiles/types";

/** One of a post's images. `url` is null when image storage isn't configured. */
export type PostMediaView = {
  assetId: Id<"media_assets">;
  url: string | null;
};

/**
 * A video post's video, as far as its card needs: its shape and length once Mux has
 * processed it (null until then). Never a playback ID: posts.getVideoPlayback checks who
 * may play it and hands out the ID with its tokens.
 */
export type PostVideoView = {
  /** Width / height. */
  aspectRatio: number | null;
  durationSeconds: number | null;
};

/**
 * The broadcast behind a `live_announcement` or `replay` post, as far as its card needs:
 * no playback ID (watching is Task 15, which checks who may play it).
 */
export type LivePostInfo = {
  sessionId: Id<"live_stream_sessions">;
  title: string;
  status: LiveStatus;
  startedAt: number | null;
  endedAt: number | null;
  /** The recording as a replay; null before the broadcast has one. */
  replayStatus: ReplayStatus | null;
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
  /** Present on a live announcement or replay: its broadcast, or null if that is gone. */
  live?: LivePostInfo | null;
  /** Present on a video post (`media` is empty): its video, or null if that is gone. */
  video?: PostVideoView | null;
};
