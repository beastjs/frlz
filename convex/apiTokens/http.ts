import { internal } from "../_generated/api";
import { httpAction } from "../_generated/server";
import { configured, TOKEN_PATTERN, tokenDigest } from "./policy";

export function inspectRequest(req: Request): { status: 400 | 401 | 413 } | { secret: string } {
  const url = new URL(req.url);
  if (req.method !== "GET" || url.protocol !== "https:" || url.search) return { status: 400 };
  let size = 0;
  // Header values in the Fetch API are byte strings.
  req.headers.forEach((value, name) => { size += name.length + value.length; });
  if (size > 8192) return { status: 400 };
  if (req.body !== null || req.headers.has("transfer-encoding") || (req.headers.get("content-length") ?? "0") !== "0") {
    return { status: 413 };
  }
  const header = req.headers.get("authorization");
  if (!header?.startsWith("Bearer ") || req.headers.has("x-api-key") || req.headers.has("cookie")
    || req.headers.has("proxy-authorization")) return { status: 401 };
  const secret = header.slice(7);
  return TOKEN_PATTERN.test(secret) ? { secret } : { status: 401 };
}

function failure(status: number, delay?: number) {
  const headers = new Headers({ "Cache-Control": "no-store" });
  if (delay !== undefined) headers.set("Retry-After", String(delay));
  return Response.json({ error: "Request denied" }, { status, headers });
}

export const identify = httpAction(async (ctx, req) => {
  if (!configured()) return failure(401);
  try {
    const parsed = inspectRequest(req);
    const request = "secret" in parsed ? { digest: await tokenDigest(parsed.secret) } : parsed;
    const result = await ctx.runMutation(internal.apiTokens.resolve.resolve, { request });
    if (result.status !== 200) return failure(result.status, result.status === 429 ? result.retryAfter : undefined);
    return Response.json(result.profile, { headers: { "Cache-Control": "no-store" } });
  } catch {
    // Keep transport and validation details out of logs and responses.
    return failure(500);
  }
});
