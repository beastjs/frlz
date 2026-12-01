import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import { requireUser } from "./lib/auth";
import { fail } from "./lib/errors";
import { validateDisplayName } from "./profiles/fields";
import { validateUsername, usernameKey } from "./profiles/username";
import { profileForUser, profileForUsername, searchTextFor } from "./profiles/view";

/**
 * Gives the caller their username and profile. Once only: a second claim is
 * `VALIDATION`. Uniqueness is case-insensitive and checked in this same transaction,
 * so two people racing for one name conflict and Convex retries the loser, who then
 * sees `USERNAME_TAKEN`.
 */
export const claimUsername = mutation({
  args: { username: v.string(), displayName: v.string() },
  handler: async (ctx, args): Promise<Id<"profiles">> => {
    const user = await requireUser(ctx);
    if ((await profileForUser(ctx, user._id)) !== null) return fail("VALIDATION", "You already have a username.");

    const username = args.username.trim();
    const usernameProblem = validateUsername(username);
    if (usernameProblem !== null) return fail("VALIDATION", usernameProblem);
    const displayName = args.displayName.trim();
    const displayNameProblem = validateDisplayName(displayName);
    if (displayNameProblem !== null) return fail("VALIDATION", displayNameProblem);

    if ((await profileForUsername(ctx, username)) !== null) return fail("USERNAME_TAKEN");

    return await ctx.db.insert("profiles", {
      userId: user._id,
      username,
      usernameLower: usernameKey(username),
      displayName,
      isPrivate: false,
      searchText: searchTextFor(username, displayName),
      active: user.status === "active",
    });
  },
});

/**
 * Onboarding's live check: true when `username` is valid and nobody holds it in any
 * case. Signed-in callers only.
 */
export const isUsernameAvailable = query({
  args: { username: v.string() },
  handler: async (ctx, args): Promise<boolean> => {
    await requireUser(ctx);
    const username = args.username.trim();
    if (validateUsername(username) !== null) return false;
    return (await profileForUsername(ctx, username)) === null;
  },
});
