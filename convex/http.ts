import { httpRouter } from "convex/server";
import { muxWebhook } from "./live/webhooks";
import { IMAGE_PATH_PREFIX, serveImage } from "./media/serve";
import { registerMembershipWebhook } from "./memberships/webhook";

const http = httpRouter();

http.route({ pathPrefix: IMAGE_PATH_PREFIX, method: "GET", handler: serveImage });
// Mux live-stream and asset events (live/webhooks.ts). The mux component's own
// /mux/webhook route is not registered.
http.route({ path: "/webhooks/mux", method: "POST", handler: muxWebhook });
registerMembershipWebhook(http);

export default http;
