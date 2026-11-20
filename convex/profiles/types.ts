import type { Id } from "../_generated/dataModel";

/**
 * A profile as every client sees it. Image URLs are resolved on the server at read
 * time (null until Task 5 adds uploads); clients never send or store URLs.
 */
export type ProfileView = {
  userId: Id<"users">;
  username: string;
  displayName: string;
  bio?: string;
  website?: string;
  avatarUrl: string | null;
  coverUrl: string | null;
  isPrivate: boolean;
  /** Staff-granted badge (`users.verified`). */
  verified: boolean;
  /** True when the viewer is this profile's owner. */
  isSelf: boolean;
};
