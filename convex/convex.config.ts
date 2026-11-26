import mux from "@mux/convex/convex.config.js";
import r2 from "@convex-dev/r2/convex.config.js";
import rateLimiter from "@convex-dev/rate-limiter/convex.config.js";
import shardedCounter from "@convex-dev/sharded-counter/convex.config.js";
import workpool from "@convex-dev/workpool/convex.config.js";
import { defineApp } from "convex/server";

// Convex components this app mounts. Each one is also registered for tests in
// convex/test/helpers.testing.ts (`registerComponents`).
const app = defineApp();
app.use(r2);
app.use(shardedCounter);
// Feed fan-out and cleanup jobs (convex/feed/pool.ts).
app.use(workpool, { name: "feedPool" });
// A mirror of Mux-side objects (live streams, later uploads and assets). The app's own
// live tables stay the source of truth. Every write goes through
// live/providers/mux/sanitize.ts, which strips stream keys first; its queries are never
// exposed to clients, and its /mux/webhook route is not registered (Task 14 owns
// /webhooks/mux).
app.use(mux, { name: "mux" });
// Per-user quotas (convex/lib/rateLimits.ts): chat sends now, more limits later.
app.use(rateLimiter);

export default app;
