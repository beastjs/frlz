// Public search, also available to signed-out visitors.
import { type Infer, v } from "convex/values";
import { query } from "./_generated/server";
import { getCurrentUser } from "./lib/auth";
import { vLiveCard } from "./live/types";
import { vOriginalPostView } from "./posts/types";
import { type ProfileView, vProfileView } from "./profiles/types";
import { searchContent, vHashtagResult } from "./search/content";
import { searchPeople } from "./search/people";
import { resultLimit, searchTerms } from "./search/query";

const SEARCH_ARGS = { q: v.string(), limit: v.optional(v.number()) };
const PREVIEW_LIMIT = 5;
const vSearchResults = v.object({
  users: v.array(vProfileView),
  posts: v.array(vOriginalPostView),
  live: v.array(vLiveCard),
  hashtags: v.array(vHashtagResult),
});
export type SearchResults = Infer<typeof vSearchResults>;

/**
 * People whose username or display name matches `q` (the last word as a prefix), best
 * match first: up to `limit` (default 20, at most 50) profile cards. An empty `q` finds
 * nobody. Never includes suspended or deleted accounts, or anyone in a block with you.
 */
export const users = query({
  args: SEARCH_ARGS,
  returns: v.array(vProfileView),
  handler: async (ctx, args): Promise<ProfileView[]> => {
    const terms = searchTerms(args.q);
    if (terms === null) return [];
    const viewer = await getCurrentUser(ctx);
    return await searchPeople(ctx, terms, resultLimit(args.limit), viewer);
  },
});

export const posts = query({
  args: SEARCH_ARGS,
  returns: v.array(vOriginalPostView),
  handler: async (ctx, args) => {
    const terms = searchTerms(args.q);
    if (terms === null) return [];
    return await searchContent(ctx, await getCurrentUser(ctx)).posts(terms, resultLimit(args.limit));
  },
});

export const live = query({
  args: SEARCH_ARGS,
  returns: v.array(vLiveCard),
  handler: async (ctx, args) => {
    const terms = searchTerms(args.q);
    if (terms === null) return [];
    return await searchContent(ctx, await getCurrentUser(ctx)).live(terms, resultLimit(args.limit));
  },
});

export const hashtags = query({
  args: SEARCH_ARGS,
  returns: v.array(vHashtagResult),
  handler: async (ctx, args) => {
    const terms = searchTerms(args.q);
    if (terms === null) return [];
    return await searchContent(ctx, await getCurrentUser(ctx)).hashtags(terms, resultLimit(args.limit));
  },
});

export const all = query({
  args: { q: v.string() },
  returns: vSearchResults,
  handler: async (ctx, args): Promise<SearchResults> => {
    const terms = searchTerms(args.q);
    if (terms === null) return { users: [], posts: [], live: [], hashtags: [] };
    const viewer = await getCurrentUser(ctx);
    const content = searchContent(ctx, viewer);
    const [users, posts, live, hashtags] = await Promise.all([
      searchPeople(ctx, terms, PREVIEW_LIMIT, viewer),
      content.posts(terms, PREVIEW_LIMIT),
      content.live(terms, PREVIEW_LIMIT),
      content.hashtags(terms, PREVIEW_LIMIT),
    ]);
    return { users, posts, live, hashtags };
  },
});
