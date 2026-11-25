// Search. Public: signed-out visitors may search too. Each kind of result has its
// helper in `search/` (Task 23 adds posts, live and hashtags beside people).
import { v } from "convex/values";
import { query } from "./_generated/server";
import { getCurrentUser } from "./lib/auth";
import type { ProfileView } from "./profiles/types";
import { searchPeople } from "./search/people";
import { resultLimit, searchTerms } from "./search/query";

/**
 * People whose username or display name matches `q` (the last word as a prefix), best
 * match first: up to `limit` (default 20, at most 50) profile cards. An empty `q` finds
 * nobody. Never includes suspended or deleted accounts, or anyone in a block with you.
 */
export const users = query({
  args: { q: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, args): Promise<ProfileView[]> => {
    const terms = searchTerms(args.q);
    if (terms === null) return [];
    const viewer = await getCurrentUser(ctx);
    return await searchPeople(ctx, terms, resultLimit(args.limit), viewer);
  },
});
