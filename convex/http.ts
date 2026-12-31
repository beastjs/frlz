import { httpRouter } from "convex/server";
import { identify } from "./apiTokens/http";
import { muxWebhook } from "./live/webhooks";
import { IMAGE_PATH_PREFIX, serveImage } from "./media/serve";
import { registerMembershipWebhook } from "./memberships/webhook";
import { MESSAGE_ATTACHMENT_PATH } from "./messages/attachmentRules";
import { attachmentPreflight, serveAttachment } from "./messages/serveAttachment";
import { SHARE_CARD_PATH_PREFIX, serveShareCard } from "./posts/serveShareCard";
import { registerPremiumWebhook } from "./premium/webhook";

const http = httpRouter();
http.route({ path: "/api/v1/me", method: "GET", handler: identify });

http.route({ pathPrefix: IMAGE_PATH_PREFIX, method: "GET", handler: serveImage });
http.route({ pathPrefix: SHARE_CARD_PATH_PREFIX, method: "GET", handler: serveShareCard });
http.route({ path: MESSAGE_ATTACHMENT_PATH, method: "GET", handler: serveAttachment });
http.route({ path: MESSAGE_ATTACHMENT_PATH, method: "OPTIONS", handler: attachmentPreflight });
// Mux live-stream and asset events (live/webhooks.ts). The mux component's own
// /mux/webhook route is not registered.
http.route({ path: "/webhooks/mux", method: "POST", handler: muxWebhook });
registerMembershipWebhook(http);
registerPremiumWebhook(http);

export default http;
