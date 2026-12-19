import { internal } from "../_generated/api";
import { httpAction } from "../_generated/server";
import { chatImageStorage } from "../media/r2";
import { messageImageType } from "./attachmentRules";

// Access uses an explicit Authorization header. This route does not use cookies.
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization",
  "Cache-Control": "no-store",
};

export const attachmentPreflight = httpAction(async () => new Response(null, { status: 204, headers: corsHeaders }));

export const serveAttachment = httpAction(async (ctx, request) => {
  const { searchParams } = new URL(request.url);
  const messageFromUrl = searchParams.get("message") ?? "";
  const link = searchParams.get("link");
  let file: Blob | null;
  const isLink = link === "direct" || link === "live" || link === "comment";
  if (isLink) {
    const query = link === "comment" ? internal.comments.linkPreviewImage
      : link === "direct" ? internal.messages.linkPreviewImage : internal.chat.linkPreviewImage;
    const imageId = await ctx.runQuery(query, { messageFromUrl });
    file = imageId === null ? null : await ctx.storage.get(imageId);
  } else {
    const index = searchParams.get("file");
    if (index === null || !/^\d$/.test(index)) return new Response(null, { status: 404, headers: corsHeaders });
    const attachment = await ctx.runQuery(internal.messages.attachmentLocation, { messageFromUrl, file: Number(index) });
    if (attachment === null) return new Response(null, { status: 404, headers: corsHeaders });
    file = "r2Key" in attachment ? await chatImageStorage.read(attachment.r2Key) : await ctx.storage.get(attachment.storageId);
  }
  if (file === null) return new Response(null, { status: 404, headers: corsHeaders });
  const preview = isLink || searchParams.get("preview") === "1";
  const imageType = preview ? await messageImageType(file) : null;
  if (preview && imageType === null) return new Response(null, { status: 415, headers: corsHeaders });
  return new Response(file, {
    headers: {
      ...corsHeaders,
      "Content-Type": imageType ?? "application/octet-stream",
      "Content-Disposition": preview ? "inline" : "attachment",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
    },
  });
});
