import type { Id } from "../_generated/dataModel";
import type { LinkPreview } from "../lib/linkPreviews";
import type { ProfileView } from "../profiles/types";

/** How a post's top-level comments are ordered (the pinned one always comes first). */
export type CommentSort = "top" | "new";

/**
 * A comment as one viewer sees it. A deleted top-level comment that still has replies
 * is a placeholder: `deleted`, with no author, text or likes, so it never says who wrote it.
 */
export type CommentView = {
  commentId: Id<"comments">;
  postId: Id<"posts">;
  /** The top-level comment this replies to; null for a top-level comment. */
  parentId: Id<"comments"> | null;
  /** Null on a deleted placeholder. */
  author: ProfileView | null;
  /** Null on a deleted placeholder. */
  text: string | null;
  linkPreview?: LinkPreview;
  deleted: boolean;
  pinned: boolean;
  createdAt: number;
  likes: number;
  /** Whether the viewer liked it (false signed out). */
  viewerLiked: boolean;
  /** Replies that aren't deleted (0 for a reply). Can include replies hidden from you. */
  replies: number;
  /** The viewer wrote it or the post. */
  canDelete: boolean;
  /** The viewer wrote the post, and it is a live top-level comment. */
  canPin: boolean;
};
