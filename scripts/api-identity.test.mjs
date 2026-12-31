import assert from "node:assert/strict";
import { test } from "node:test";
import { checkIdentity } from "./api-identity.mjs";

const pin = { origin: "https://fixture.convex.site", userId: "user-a" };
const profile = { userId: "user-a", username: "fixture", displayName: "Test" };
const synthetic = "sc1_" + "b".repeat(64);

test("only GET the pinned identity, without redirects or caching", async () => {
  const calls = [];
  const result = await checkIdentity(pin, synthetic, async (url, init) => {
    calls.push({ url, init });
    return Response.json(profile);
  });
  assert.deepEqual(result, profile);
  assert.equal(calls.length, 1);
  const [{ url, init }] = calls;
  assert.equal(url, pin.origin + "/api/v1/me");
  assert.equal(init.method, "GET");
  assert.equal(init.redirect, "error");
  assert.equal(init.cache, "no-store");
  assert.equal(init.headers.Authorization, "Bearer " + synthetic);
  assert.ok(init.signal instanceof AbortSignal);
});

test("refuse untrusted origins, missing pins and malformed secrets before transport", async () => {
  let requests = 0;
  const send = () => { requests++; throw Error("unreachable"); };
  for (const origin of ["http://fixture.convex.site", "https://fixture.convex.site.attacker.invalid",
    "https://fixture.convex.site@attacker.invalid", "https://fixture.convex.site/path", "https://test.convex.cloud", ""]) {
    await assert.rejects(checkIdentity({ ...pin, origin }, synthetic, send));
  }
  await assert.rejects(checkIdentity({ ...pin, userId: "" }, synthetic, send));
  await assert.rejects(checkIdentity(pin, "bad", send));
  assert.equal(requests, 0);
});

test("deny redirects, throttling, network failures, wrong IDs and unexpected fields without leaking values", async () => {
  for (const send of [
    () => Response.redirect("https://other.convex.site"),
    () => Response.json(profile, { status: 429 }),
    () => Response.json(profile, { status: 401 }),
    () => { throw new DOMException(synthetic, "TimeoutError"); },
    () => Response.json({ ...profile, userId: "other" }),
    () => Response.json({ ...profile, email: synthetic }),
    () => Response.json({ ...profile, username: 1 }),
    () => Response.json(null),
    () => new Response(synthetic),
  ]) {
    await assert.rejects(checkIdentity(pin, synthetic, send), { message: "Identity check failed." });
  }
});
