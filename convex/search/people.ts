// People search over `profiles.search_text` ("username displayName", lowercased).
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { isBlockedEither } from "../lib/visibility";
import type { ProfileView } from "../profiles/types";
import { toProfileView } from "../profiles/view";

/**
 * Extra matches read past `limit`, so dropping the few people in a block with the
 * viewer (filtered after the search) doesn't leave the list visibly short.
 */
const BLOCK_SLACK = 10;

/**
 * Up to `limit` profile cards matching `terms`, best match first, as `viewer` (null when
 * signed out) sees them. Suspended and deleted accounts are left out by the search index
 * itself (`profiles.active`); anyone in a block with the viewer, either way, afterwards.
 */
export async function searchPeople(
  ctx: QueryCtx,
  terms: string,
  limit: number,
  viewer: Doc<"users"> | null,
): Promise<ProfileView[]> {
  const matches = await ctx.db
    .query("profiles")
    .withSearchIndex("search_text", (q) => q.search("searchText", terms).eq("active", true))
    .take(limit + BLOCK_SLACK);

  const cards = await Promise.all(
    matches.map(async (profile) => {
      if (viewer !== null && profile.userId !== viewer._id && (await isBlockedEither(ctx, viewer._id, profile.userId))) {
        return null;
      }
      const owner = await ctx.db.get("users", profile.userId);
      // `active` is a copy; the account row has the last word.
      if (owner === null || owner.status !== "active") return null;
      return await toProfileView(ctx, profile, owner, viewer?._id ?? null);
    }),
  );
  return cards.filter((card) => card !== null).slice(0, limit);
}
