// Reading profiles: lookups by index and the ProfileView every query returns.
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { ProfileView } from "./types";
import { usernameKey } from "./username";

export async function profileForUser(ctx: QueryCtx, userId: Id<"users">): Promise<Doc<"profiles"> | null> {
  return await ctx.db
    .query("profiles")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
}

export async function profileForUsername(ctx: QueryCtx, username: string): Promise<Doc<"profiles"> | null> {
  return await ctx.db
    .query("profiles")
    .withIndex("by_username_lower", (q) => q.eq("usernameLower", usernameKey(username)))
    .unique();
}

/** What people search matches against. */
export function searchTextFor(username: string, displayName: string): string {
  return `${username} ${displayName}`.toLowerCase();
}

/** `profile` as `viewerId` sees it. Image URLs stay null until Task 5 resolves asset ids. */
export function toProfileView(profile: Doc<"profiles">, owner: Doc<"users">, viewerId: Id<"users"> | null): ProfileView {
  return {
    userId: profile.userId,
    username: profile.username,
    displayName: profile.displayName,
    ...(profile.bio === undefined ? {} : { bio: profile.bio }),
    ...(profile.website === undefined ? {} : { website: profile.website }),
    avatarUrl: null,
    coverUrl: null,
    isPrivate: profile.isPrivate,
    verified: owner.verified,
    isSelf: viewerId === profile.userId,
  };
}
