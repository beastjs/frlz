// What a shared post's card shows (the picture platforms put beside its link), and who may
// have one. A crawler is a signed-out stranger: a post one of those can't see has no card
// and no metadata, whoever asks. Drawn by shareCardRender.ts, served by serveShareCard.ts.
import { type Infer, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { env, internalQuery, type QueryCtx } from "../_generated/server";
import { profileCard } from "../graph/people";
import { canViewPost } from "../lib/visibility";
import { sessionAccess } from "../live/access";
import { sessionThumbnailUrl } from "../live/thumbnails";
import { servableImageKey } from "../media/assets";
import { r2Configured } from "../media/r2";
import { POST_MEDIA_MAX } from "./rules";
import { videoAssetOf } from "./video";

/** More than any card layout can show. */
const CARD_TEXT_MAX = 420;
/** Raise when shareCardImage.ts draws the same card differently: stored cards are then drawn again. */
const CARD_DESIGN = 1;

export const vShareCard = v.object({
  author: v.object({
    displayName: v.string(),
    username: v.string(),
    verified: v.boolean(),
    avatarUrl: v.union(v.string(), v.null()),
  }),
  /** The post's text, or its broadcast's title; "" when it has neither. */
  text: v.string(),
  picture: v.union(
    v.object({ kind: v.literal("image"), url: v.string() }),
    // Playback is signed-only: this stays on the server, for the renderer to sign a frame.
    v.object({ kind: v.literal("video"), playbackId: v.string() }),
    v.null(),
  ),
  badge: v.union(v.literal("LIVE"), v.literal("REPLAY"), v.literal("ENDED"), v.null()),
});
export type ShareCard = Infer<typeof vShareCard>;

const vCurrentCard = v.object({
  /** The post shown: for a repost, its original. */
  postId: v.id("posts"),
  card: vShareCard,
  /** Changes whenever the card would, so its address does too and platforms fetch it again. */
  version: v.string(),
  /** The card's file, when an up-to-date one is stored. */
  imageId: v.union(v.id("_storage"), v.null()),
});
export type CurrentCard = Infer<typeof vCurrentCard>;

export function clip(text: string, max: number): string {
  const characters = Array.from(text);
  return characters.length <= max ? text : `${characters.slice(0, max - 1).join("")}…`;
}

/** The post a card is about (a repost's original), when a signed-out visitor may see it. */
async function publicTarget(ctx: QueryCtx, postId: string): Promise<Doc<"posts"> | null> {
  const id = ctx.db.normalizeId("posts", postId);
  const post = id === null ? null : await ctx.db.get("posts", id);
  if (post === null || !(await canViewPost(ctx, null, post))) return null;
  if (post.repostOfId === undefined) return post;
  const original = await ctx.db.get("posts", post.repostOfId);
  if (original === null || original.repostOfId !== undefined || !(await canViewPost(ctx, null, original))) return null;
  return original;
}

async function pictureOf(ctx: QueryCtx, post: Doc<"posts">): Promise<ShareCard["picture"]> {
  if (post.type === "video") {
    const asset = await videoAssetOf(ctx, post._id);
    if (asset?.status === "ready" && asset.muxPlaybackId !== undefined) return { kind: "video", playbackId: asset.muxPlaybackId };
  }
  if ((post.type === "image" || post.type === "carousel") && r2Configured()) {
    const media = await ctx.db.query("post_media").withIndex("by_post", (q) => q.eq("postId", post._id)).take(POST_MEDIA_MAX);
    const [first] = media.sort((a, b) => a.order - b.order);
    if (first !== undefined && servableImageKey(await ctx.db.get("media_assets", first.assetId)) !== null) {
      return { kind: "image", url: `${env.CONVEX_SITE_URL}/img/${first.assetId}?share=1` };
    }
  }
  const linkImage = post.linkPreview?.imageId;
  const url = linkImage === undefined ? null : await ctx.storage.getUrl(linkImage);
  return url === null ? null : { kind: "image", url };
}

/** The broadcast's part of a live post's card, when a signed-out visitor may watch it. */
async function broadcastOf(ctx: QueryCtx, post: Doc<"posts">): Promise<Pick<ShareCard, "text" | "picture" | "badge"> | null> {
  if (post.liveSessionId === undefined) return null;
  const session = await ctx.db.get("live_stream_sessions", post.liveSessionId);
  if (session === null || (await sessionAccess(ctx, null, session)).kind !== "granted") return null;
  const url = await sessionThumbnailUrl(ctx, session.thumbnailAssetId);
  const onAir = session.status === "live" || session.status === "reconnecting";
  // An announcement keeps its type after the broadcast: only the session knows its replay is ready.
  const replay = post.type === "replay" || (session.status === "ended" && session.replayStatus === "ready");
  return {
    text: session.title,
    picture: url === null ? null : { kind: "image", url },
    badge: onAir ? "LIVE" : replay ? "REPLAY" : session.status === "ended" ? "ENDED" : null,
  };
}

async function cardVersion(card: ShareCard): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([CARD_DESIGN, card])));
  return Array.from(new Uint8Array(digest).slice(0, 6), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The card for `postId`, or null when a signed-out visitor can't see the post. */
export async function shareCard(ctx: QueryCtx, postId: string): Promise<{ postId: Id<"posts">; card: ShareCard; version: string } | null> {
  const post = await publicTarget(ctx, postId);
  if (post === null) return null;
  const [author, broadcast, picture] = await Promise.all([
    profileCard(ctx, post.authorId, null),
    broadcastOf(ctx, post),
    pictureOf(ctx, post),
  ]);
  if (author === null) return null;
  const text = (post.text ?? "").replace(/[^\S\n]+/g, " ").replace(/ ?\n\s*/g, "\n").trim();
  const card: ShareCard = {
    author: { displayName: author.displayName, username: author.username, verified: author.verified, avatarUrl: author.avatarUrl },
    text: clip(text || (broadcast?.text ?? ""), CARD_TEXT_MAX),
    picture: broadcast?.picture ?? picture,
    badge: broadcast?.badge ?? null,
  };
  return { postId: post._id, card, version: await cardVersion(card) };
}

export const card = internalQuery({
  args: { postId: v.string() },
  returns: v.union(v.null(), vCurrentCard),
  handler: async (ctx, args): Promise<CurrentCard | null> => {
    const current = await shareCard(ctx, args.postId);
    if (current === null) return null;
    const stored = await ctx.db.query("share_cards").withIndex("by_post", (q) => q.eq("postId", current.postId)).unique();
    return { ...current, imageId: stored?.version === current.version ? stored.imageId : null };
  },
});
