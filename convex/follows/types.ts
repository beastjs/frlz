import type { Id } from "../_generated/dataModel";
import type { ProfileView } from "../profiles/types";

/**
 * How the viewer and an account are connected, from the viewer's side:
 * - `self`: it is the viewer's own account.
 * - `following` / `requested`: the viewer follows it, or has asked to.
 * - `follows_you`: it follows the viewer, not the other way round.
 * - `mutual`: both follow each other.
 * - `blocked`: the viewer has blocked the account. Someone the account blocked gets
 *   `none` with no content instead, so they can't tell they were blocked.
 */
export type RelationshipState = "self" | "none" | "following" | "requested" | "follows_you" | "mutual" | "blocked";

export type Relationship = {
  state: RelationshipState;
  /** Whether the viewer may see the account's posts, lives, replays and follow lists. */
  canViewContent: boolean;
};

/** A pending request in your inbox: who asked, and the id to answer it with. */
export type FollowRequestCard = ProfileView & { requestId: Id<"follow_requests"> };
