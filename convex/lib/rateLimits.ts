// THE app's rate limits: one shared RateLimiter (the @convex-dev/rate-limiter component,
// mounted in convex.config.ts). Every limit is named here, so Tasks 18 and 26 add theirs
// to this file. Limits are checked inside the calling mutation's transaction: a refused
// or failed call consumes nothing.
import { RateLimiter, SECOND } from "@convex-dev/rate-limiter";
import { components } from "../_generated/api";

export const rateLimiter = new RateLimiter(components.rateLimiter, {
  /** chat.send, per user (creators included): bursts of 3, then one every ~1.7 s. */
  chatSend: { kind: "token bucket", rate: 3, period: 5 * SECOND, capacity: 3 },
  /** reactions.sendLive, per user across broadcasts: 5 a second, the 6th waits for a token. */
  liveReaction: { kind: "token bucket", rate: 5, period: SECOND, capacity: 5 },
});
