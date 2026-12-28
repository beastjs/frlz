import { type Infer, v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { vLinkPreview } from "../lib/linkPreviews";
import { vLiveStatus, vPostStatus, vPostType, vReactionType, vVisibility } from "../lib/validators";
import { vReplayStatus } from "../live/schema";
import { vProfileView } from "../profiles/types";

const vNullableNumber = v.union(v.number(), v.null());
const vNullableString = v.union(v.string(), v.null());

/** One of a post's images. `url` is null when image storage isn't configured. */
const vPostMediaView = v.object({ assetId: v.id("media_assets"), url: vNullableString });
export type PostMediaView = Infer<typeof vPostMediaView>;

/**
 * A video post's video, as far as its card needs: its shape and length once Mux has
 * processed it (null until then). Never a playback ID: posts.getVideoPlayback checks who
 * may play it and hands out the ID with its tokens.
 */
const vPostVideoView = v.object({
  /** Width / height. */
  aspectRatio: vNullableNumber,
  durationSeconds: vNullableNumber,
});
export type PostVideoView = Infer<typeof vPostVideoView>;

/**
 * The broadcast behind a `live_announcement` or `replay` post, as far as its card needs:
 * no playback ID (watching is Task 15, which checks who may play it).
 */
const vLivePostInfo = v.object({
  sessionId: v.id("live_stream_sessions"),
  title: v.string(),
  status: vLiveStatus,
  thumbnailUrl: vNullableString,
  startedAt: vNullableNumber,
  endedAt: vNullableNumber,
  /** The recording as a replay; null before the broadcast has one. */
  replayStatus: v.union(vReplayStatus, v.null()),
});
export type LivePostInfo = Infer<typeof vLivePostInfo>;

/**
 * A post as one viewer sees it. Only ever built for a viewer `canViewPost` allows, so
 * its image URLs (which carry the post's capability token) never reach anyone else.
 */
export const vOriginalPostView = v.object({
  postId: v.id("posts"),
  type: vPostType,
  text: vNullableString,
  linkPreview: v.optional(vLinkPreview),
  visibility: vVisibility,
  status: vPostStatus,
  createdAt: v.number(),
  /** When the text last changed after posting; null when never. */
  editedAt: vNullableNumber,
  author: vProfileView,
  /** In display order. */
  media: v.array(vPostMediaView),
  /**
   * `reactions` is the total of every type (reactions.summary splits it); `comments`
   * counts comments and replies that aren't deleted; `reposts` the live reposts. All
   * zeros on a repost (its `repostOf` has the original's).
   */
  counts: v.object({ reactions: v.number(), comments: v.number(), reposts: v.number() }),
  /** The viewer's reaction, when they have one (absent signed out). */
  viewerReaction: v.optional(vReactionType),
  /** Whether the viewer saved it (false signed out). */
  bookmarked: v.boolean(),
  /** Whether the viewer reposted it, for the repost button's undo state (false signed out, and on a repost). */
  viewerReposted: v.boolean(),
  /** On your own "Only you" post: how many people you shared it with. Never sent to anyone else. */
  sharedWithCount: v.optional(v.number()),
  /** On an "Only you" post its author shared with the viewer. */
  sharedWithViewer: v.optional(v.literal(true)),
  /** Present on a live announcement or replay: its broadcast, or null if that is gone. */
  live: v.optional(v.union(v.null(), vLivePostInfo)),
  /** Present on a video post (`media` is empty): its video, or null if that is gone. */
  video: v.optional(v.union(v.null(), vPostVideoView)),
});

/** A square on the profile's Media tab (posts/mediaTiles.ts). It never carries a playback ID. */
export interface MediaTileView {
  postId: Id<"posts">;
  type: "image" | "carousel" | "video";
  /** A video Mux hasn't finished; only its author is ever sent one. */
  processing: boolean;
  createdAt: number;
  /** The first image; null on a video, whose still comes with its playback tokens. */
  imageUrl: string | null;
  /** How many images the post has (1 on a video). */
  mediaCount: number;
  /** A ready video's length. */
  durationSeconds: number | null;
}

/** A tile for media someone shared with the viewer (postShares.listMedia). */
export interface SharedMediaTileView extends MediaTileView {
  /** Its author's username. */
  sharedBy: string;
}

export type PostView = Infer<typeof vOriginalPostView> & {
  /**
   * Present only on a repost (`author` is who reposted): the original as the viewer sees
   * it, or null ("Post unavailable") when it is deleted, removed, no longer public, or
   * hidden from the viewer. It never says which.
   */
  repostOf?: PostView | null;
};
