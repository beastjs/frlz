// Keeping a post's hashtags and mentions in step with its text. Each sync writes only
// the difference, so an edit that keeps a tag keeps its row (and the tag's count).
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { notify } from "../notifications/notify";
import { profileForUsername } from "../profiles/view";
import { hashtagCounter, hashtagKey } from "./counters";
import { extractHashtags, extractMentions } from "./parse";
import { POST_HASHTAGS_MAX, POST_MENTIONS_MAX } from "./rules";

/** Adds or removes one post from `tag`'s count, creating the tag's row on first use. */
async function bumpHashtag(ctx: MutationCtx, tag: string, by: 1 | -1): Promise<void> {
  if (by > 0) {
    const row = await ctx.db
      .query("hashtags")
      .withIndex("by_tag", (q) => q.eq("tag", tag))
      .unique();
    if (row === null) await ctx.db.insert("hashtags", { tag });
    await hashtagCounter.inc(ctx, hashtagKey(tag));
  } else {
    await hashtagCounter.dec(ctx, hashtagKey(tag));
  }
}

/** Makes `post`'s tag rows match `text` (none when the post is deleted: pass ""). */
export async function syncHashtags(ctx: MutationCtx, post: Doc<"posts">, text: string): Promise<void> {
  const next = new Set(extractHashtags(text));
  // Bounded: create and update refuse text with more than POST_HASHTAGS_MAX tags.
  const rows = await ctx.db
    .query("post_hashtags")
    .withIndex("by_post", (q) => q.eq("postId", post._id))
    .take(POST_HASHTAGS_MAX);
  const current = new Set(rows.map((row) => row.tag));
  for (const row of rows) {
    if (next.has(row.tag)) continue;
    await ctx.db.delete("post_hashtags", row._id);
    await bumpHashtag(ctx, row.tag, -1);
  }
  for (const tag of next) {
    if (current.has(tag)) continue;
    await ctx.db.insert("post_hashtags", { postId: post._id, tag, createdAt: post.createdAt });
    await bumpHashtag(ctx, tag, 1);
  }
}

/** The accounts `text` mentions, resolved now: unknown usernames and the author are left out. */
export async function mentionedUsers(ctx: MutationCtx, authorId: Id<"users">, text: string): Promise<Set<Id<"users">>> {
  const users = new Set<Id<"users">>();
  for (const username of extractMentions(text)) {
    const profile = await profileForUsername(ctx, username);
    if (profile !== null && profile.userId !== authorId) users.add(profile.userId);
  }
  return users;
}

/**
 * Tells everyone `post` mentions who hasn't been told yet: for a published post whose
 * audience changed, since a mention `notify` skipped (they couldn't see the post) may
 * now be news. Never tells anyone twice about one post.
 */
export async function notifyMentions(ctx: MutationCtx, post: Doc<"posts">): Promise<void> {
  const rows = await ctx.db
    .query("mentions")
    .withIndex("by_post_and_comment", (q) => q.eq("postId", post._id).eq("commentId", undefined))
    .take(POST_MENTIONS_MAX);
  for (const row of rows) await notify(ctx, { userId: row.userId, type: "mention", actorId: post.authorId, postId: post._id });
}

/**
 * Makes `post`'s mention rows match `text` (none when the post is deleted: pass ""), and
 * tells each newly mentioned account (`mention`). Callers sync only published posts, so
 * that is at publish time and on edits; a video is published when Mux finishes it.
 * `notify` reads the post as it is now, and never tells anyone twice about one post.
 */
export async function syncMentions(ctx: MutationCtx, post: Doc<"posts">, text: string): Promise<void> {
  const next = await mentionedUsers(ctx, post.authorId, text);
  const rows = await ctx.db
    .query("mentions")
    .withIndex("by_post_and_comment", (q) => q.eq("postId", post._id).eq("commentId", undefined))
    .take(POST_MENTIONS_MAX);
  const current = new Set(rows.map((row) => row.userId));
  for (const row of rows) {
    if (!next.has(row.userId)) await ctx.db.delete("mentions", row._id);
  }
  for (const userId of next) {
    if (!current.has(userId)) {
      await ctx.db.insert("mentions", { userId, postId: post._id, authorId: post.authorId, createdAt: Date.now() });
      await notify(ctx, { userId, type: "mention", actorId: post.authorId, postId: post._id });
    }
  }
}
