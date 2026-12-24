"use node";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";
import { muxProvider } from "../live/providers/mux/client";
import type { ShareCard } from "./share";
import { drawShareCard } from "./shareCardImage";

const PICTURE_TIMEOUT_MS = 4_000;
/** Uploads are at most 10 MB (media/rules.ts); a Mux frame is far smaller. */
const PICTURE_MAX_BYTES = 12 * 1024 * 1024;
const FRAME_TOKEN_SECONDS = 60;

/** The picture's address. A video's frame is signed for the moment it takes to fetch it; the token never leaves this action. */
async function pictureUrl(picture: NonNullable<ShareCard["picture"]>): Promise<string> {
  if (picture.kind === "image") return picture.url;
  const token = await muxProvider().createPlaybackToken(picture.playbackId, { type: "thumbnail", expiresInSeconds: FRAME_TOKEN_SECONDS });
  return `https://image.mux.com/${picture.playbackId}/thumbnail.jpg?token=${token}`;
}

/** The picture's bytes, or null: a card is drawn without a picture it can't load. */
async function load(picture: ShareCard["picture"]): Promise<Uint8Array | null> {
  if (picture === null) return null;
  try {
    const response = await fetch(await pictureUrl(picture), { signal: AbortSignal.timeout(PICTURE_TIMEOUT_MS) });
    if (!response.ok || Number(response.headers.get("Content-Length")) > PICTURE_MAX_BYTES) return null;
    return new Uint8Array(await response.arrayBuffer());
  } catch {
    return null;
  }
}

/** The post's card as a JPEG, or null when a signed-out visitor can't see the post. */
export const render = internalAction({
  args: { postId: v.string() },
  returns: v.union(v.null(), v.bytes()),
  handler: async (ctx, args): Promise<ArrayBuffer | null> => {
    const card: ShareCard | null = await ctx.runQuery(internal.posts.share.card, args);
    if (card === null) return null;
    const { avatarUrl } = card.author;
    const [avatar, picture] = await Promise.all([load(avatarUrl === null ? null : { kind: "image", url: avatarUrl }), load(card.picture)]);
    const image = await drawShareCard({ card, avatar, picture });
    return new Uint8Array(image).buffer;
  },
});
