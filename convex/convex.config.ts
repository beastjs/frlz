import r2 from "@convex-dev/r2/convex.config.js";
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

export default app;
