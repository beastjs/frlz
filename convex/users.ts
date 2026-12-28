import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { getCurrentUser, requireSignedIn, requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { hasBlocked } from "./lib/visibility";
import { isSessionThumbnail } from "./live/thumbnails";
import { requireOwnReadyImage } from "./media/assets";
import { validateBio, validateDisplayName, validateWebsite } from "./profiles/fields";
import type { ProfileView } from "./profiles/types";
import { profileForUser, profileForUsername, searchTextFor, toProfileView } from "./profiles/view";
import { identityFingerprint } from "./users/identity";
import { setUserStatus } from "./users/status";

/** `profile` is null until the user claims a username (the app then shows onboarding). */
export type MeResult = { user: Doc<"users">; profile: ProfileView | null } | null;

/** The signed-in caller's account and profile, or null when signed out or not yet created. */
export const me = query({
  args: {},
  handler: async (ctx): Promise<MeResult> => {
    const user = await getCurrentUser(ctx);
    if (user === null) return null;
    const profile = await profileForUser(ctx, user._id);
    return { user, profile: profile === null ? null : await toProfileView(ctx, profile, user, user._id) };
  },
});

/**
 * A profile by username, in any case, or null when nobody holds it, the account is
 * deleted, or the owner has blocked the viewer. A blocker still gets the profile of
 * someone they blocked (the page shows "You blocked" and Unblock, from
 * `follows.relationship`); its content stays hidden (`lib/visibility`). Public: signed-out
 * visitors may call it; `isSelf` tells the owner apart.
 */
export const getByUsername = query({
  // requestId separates fresh subscriptions in the client cache. Only auth decides access.
  args: { username: v.string(), requestId: v.optional(v.number()) },
  handler: async (ctx, args): Promise<ProfileView | null> => {
    const profile = await profileForUsername(ctx, args.username.trim());
    if (profile === null) return null;
    const owner = await ctx.db.get("users", profile.userId);
    if (owner === null || owner.status === "deleted") return null;
    const viewer = await getCurrentUser(ctx);
    if (viewer !== null && (await hasBlocked(ctx, owner._id, viewer._id))) return null;
    return await toProfileView(ctx, profile, owner, viewer?._id ?? null);
  },
});

/**
 * The caller's own ready image for an avatar or cover. A broadcast's thumbnail can't be
 * one: an avatar is served publicly, which would override a restricted thumbnail's token
 * (Task 15 review M3).
 */
async function requireProfileImage(ctx: QueryCtx, ownerId: Id<"users">, assetId: Id<"media_assets">): Promise<Doc<"media_assets">> {
  const asset = await requireOwnReadyImage(ctx, ownerId, assetId);
  if (await isSessionThumbnail(ctx, asset._id)) return fail("VALIDATION", "That image is a broadcast thumbnail. Upload a separate one.");
  return asset;
}

/**
 * Edits the caller's profile. Each text field is trimmed; an empty bio or website clears
 * it. Images arrive as `media_assets` ids (never URLs): the caller's own, confirmed
 * uploads (`media.createImageUploadUrl` → PUT → `media.confirmImageUpload`).
 */
export const updateMe = mutation({
  args: {
    displayName: v.optional(v.string()),
    bio: v.optional(v.string()),
    website: v.optional(v.string()),
    avatarAssetId: v.optional(v.id("media_assets")),
    coverAssetId: v.optional(v.id("media_assets")),
  },
  handler: async (ctx, args): Promise<null> => {
    const user = await requireUser(ctx);
    const profile = await profileForUser(ctx, user._id);
    if (profile === null) return fail("VALIDATION", "Choose a username first.");

    const patch: Partial<Doc<"profiles">> = {};
    if (args.displayName !== undefined) {
      const displayName = args.displayName.trim();
      const problem = validateDisplayName(displayName);
      if (problem !== null) return fail("VALIDATION", problem);
      patch.displayName = displayName;
      patch.searchText = searchTextFor(profile.username, displayName);
    }
    if (args.bio !== undefined) {
      const bio = args.bio.trim();
      const problem = validateBio(bio);
      if (problem !== null) return fail("VALIDATION", problem);
      patch.bio = bio === "" ? undefined : bio;
    }
    if (args.website !== undefined) {
      const website = args.website.trim();
      const problem = validateWebsite(website);
      if (problem !== null) return fail("VALIDATION", problem);
      patch.website = website === "" ? undefined : website;
    }
    if (args.avatarAssetId !== undefined) {
      patch.avatarAssetId = (await requireProfileImage(ctx, user._id, args.avatarAssetId))._id;
    }
    if (args.coverAssetId !== undefined) {
      patch.coverAssetId = (await requireProfileImage(ctx, user._id, args.coverAssetId))._id;
    }
    await ctx.db.patch("profiles", profile._id, patch);
    return null;
  },
});

/**
 * Creates the caller's `users` row on first sign-in; afterwards returns the existing one.
 * Idempotent: two tabs signing in at once conflict on the `by_token` read and Convex
 * retries one, which then finds the other's row. A deleted account is never recreated
 * or reactivated.
 */
export const ensureCurrent = mutation({
  args: {},
  handler: async (ctx): Promise<Id<"users">> => {
    const identity = await ctx.auth.getUserIdentity();
    if (identity === null) return fail("UNAUTHENTICATED");
    const existing = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
      .unique();
    if (existing !== null) {
      if (existing.status === "deleted") return fail("UNAUTHENTICATED");
      if (existing.status === "active" && identity.email !== undefined && identity.email !== existing.email) {
        await ctx.db.patch("users", existing._id, { email: identity.email });
      }
      return existing._id;
    }
    const fingerprint = await identityFingerprint(identity.tokenIdentifier);
    const deleted = await ctx.db.query("deleted_identities")
      .withIndex("by_fingerprint", (q) => q.eq("fingerprint", fingerprint)).unique();
    if (deleted !== null) return fail("UNAUTHENTICATED");
    return await ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      firebaseUid: identity.subject,
      ...(identity.email === undefined ? {} : { email: identity.email }),
      role: "user",
      status: "active",
      verified: false,
      createdAt: Date.now(),
    });
  },
});

/** The caller confirms their current username. Public reads stop as soon as this commits. */
export const requestDeletion = mutation({
  args: { username: v.string() },
  returns: v.null(),
  handler: async (ctx, { username }) => {
    const user = await requireSignedIn(ctx);
    const profile = await profileForUser(ctx, user._id);
    if (profile === null || username !== profile.username) {
      return fail("VALIDATION", "Enter your current username to confirm.");
    }
    await setUserStatus(ctx, user._id, "deleted");
    await ctx.scheduler.runAfter(0, internal.users.deletion.purge, { userId: user._id });
    return null;
  },
});
