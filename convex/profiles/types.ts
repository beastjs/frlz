import { type Infer, v } from "convex/values";

/**
 * A profile as every client sees it. Image URLs are resolved on the server at read
 * time (null when none is set); clients never send or store URLs.
 */
export const vProfileView = v.object({
  userId: v.id("users"),
  username: v.string(),
  displayName: v.string(),
  bio: v.optional(v.string()),
  website: v.optional(v.string()),
  avatarUrl: v.union(v.string(), v.null()),
  coverUrl: v.union(v.string(), v.null()),
  isPrivate: v.boolean(),
  /** Staff-granted badge (`users.verified`). */
  verified: v.boolean(),
  /** True when the viewer is this profile's owner. */
  isSelf: v.boolean(),
});

export type ProfileView = Infer<typeof vProfileView>;
