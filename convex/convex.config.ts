import mux from "@mux/convex/convex.config.js";
import presence from "@convex-dev/presence/convex.config.js";
import r2 from "@convex-dev/r2/convex.config.js";
import rateLimiter from "@convex-dev/rate-limiter/convex.config.js";
import shardedCounter from "@convex-dev/sharded-counter/convex.config.js";
import stripe from "@convex-dev/stripe/convex.config.js";
import workpool from "@convex-dev/workpool/convex.config.js";
import { defineApp } from "convex/server";
import { v } from "convex/values";

// Convex components this app mounts. Each one is also registered for tests in
// convex/test/helpers.testing.ts (`registerComponents`).
const app = defineApp({
  env: {
    API_ACCESS_ENABLED: v.optional(v.string()),
    API_ISSUANCE_ENABLED: v.optional(v.string()),
    API_OWNER_ID: v.optional(v.string()),
    FIREBASE_SERVICE_ACCOUNT: v.optional(v.string()),
    STRIPE_SECRET_KEY: v.optional(v.string()),
    STRIPE_WEBHOOK_SECRET: v.optional(v.string()),
    STRIPE_BILLING_ORIGIN: v.optional(v.string()),
    STRIPE_PREMIUM_SECRET_KEY: v.optional(v.string()),
    STRIPE_PREMIUM_WEBHOOK_SECRET: v.optional(v.string()),
    STRIPE_PREMIUM_PRICE_ID: v.optional(v.string()),
  },
});
app.use(r2);
app.use(stripe);
app.use(stripe, { name: "premiumStripe" });
app.use(shardedCounter);
// Feed fan-out and cleanup jobs (convex/feed/pool.ts).
app.use(workpool, { name: "feedPool" });
// Notification fan-out to a creator's followers when they go live (convex/notifications/pool.ts).
app.use(workpool, { name: "notifyPool" });
app.use(workpool, { name: "deletionPool" });
// A mirror of Mux-side objects (live streams, later uploads and assets). The app's own
// live tables stay the source of truth. Every write goes through
// live/providers/mux/sanitize.ts, which strips stream keys first; its queries are never
// exposed to clients, and its /mux/webhook route is not registered (Task 14 owns
// /webhooks/mux).
app.use(mux, { name: "mux" });
// Per-user quotas (convex/lib/rateLimits.ts): chat sends now, more limits later.
app.use(rateLimiter);
// Who is watching a broadcast (convex/live/presence.ts). Clients never call it: our
// live.heartbeat / live.leave check access first, and only a count ever leaves the server.
app.use(presence);

export default app;
