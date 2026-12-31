# Super Crush — Scoped API tokens

**Status:** Revised proposal for review · 2026-12-30
**Repository:** beastjs/frlz · **Author:** Dessie
**Scope:** Design only. No implementation, account changes, credentials, deployment or publishing.

## Recommendation

Start with a **feature-gated, read-only pilot for Dessitron**. A local assistant can verify which Super Crush account it is connected to without receiving Google credentials, OAuth scopes or a Firebase refresh token. During the pilot the assistant can prepare drafts locally and the owner can publish through the existing composer.

| Phase | Available operations | Required token scopes |
|---|---|---|
| Pilot | `GET /api/v1/me` returns only `userId`, `username` and `displayName` | `profile:read` |
| Later, after separate approval | `POST /api/v1/posts` creates one text post with explicit visibility and returns its ID | `profile:read` and `posts:write` |

Keep publishing out of the pilot. Omit the POST route and reject requests to issue write scopes, including direct calls that bypass settings. Enabling publishing later requires a new token with explicit write consent. Existing tokens never gain permissions. **The owner must still authorize each publication**, including the account, final text and audience.

## Pilot design

### Deployment and account controls

- Default API access to off. Use server-side deployment settings for API access, issuance and, later, publishing. Require both API access and the deployment's allowlisted immutable `users._id` on issuance and every API request. Missing configuration denies access. In production, allow only Dessitron. Use a separate test account in development.
- Disabling issuance stops new tokens. Disabling API access blocks all token use and issuance. Keep Firebase-authenticated owner listing and revocation available when access is disabled or the account leaves the allowlist. Revoke affected tokens before restoring access after a compromise.
- Pin the local client to the exact HTTPS Convex site origin for its environment and refuse redirects. Use distinct credentials per deployment and include a server-derived deployment identifier in the digest input so a copied token row cannot authenticate elsewhere. Staging shares development Convex in [wrangler.jsonc](../wrangler.jsonc#L16). Treat them as one trust boundary until separated.

### Issuance and one-time display

Add **API access** to [Account settings](../src/views/AccountSettingsPage.btsx). Keep [Firebase issuer and audience checks](../convex/auth.config.ts) and [existing authorization helpers](../convex/lib/auth.ts) unchanged. Only an interactive Firebase session can manage tokens. Derive the owner from the verified `tokenIdentifier` and check ownership on every list and revoke operation. A token cannot manage credentials or act with the owner's staff privileges.

1. Require an active account with a claimed profile. For issuance, verify the Google provider and [Firebase `auth_time`](https://firebase.google.com/docs/reference/admin/node/firebase-admin.auth.decodedidtoken) server-side. The proposed sign-in window is five minutes. Reject missing, invalid, future or stale claims. If stale, prompt for same-account Google reauthentication and ensure Convex receives the refreshed identity. The existing [`reauthenticate` helper](../src/lib/firebase/auth.ts#L229) only refreshes claims. A fresh token issuance time cannot establish recent sign-in. Leave ordinary email/password and Google login unchanged.
2. Offer one active `profile:read` token with a bounded name and a proposed seven-day maximum lifetime. Enforce the scope, expiry, owner limit and issuance quota server-side in the transaction that stores the digest. Reject unknown or duplicate scopes. Require revocation or expiry before replacement.
3. Generate at least 256 random bits with a cryptographically secure source in an authenticated server action. Pass only the deployment-bound SHA-256 digest of the full opaque credential and safe metadata to an internal mutation. Recheck eligibility there. Store owner ID, digest, name, display-safe fingerprint, scopes, creation, expiry and optional revocation time in `api_tokens`. Index by digest and owner. List only owner-visible metadata and a revocation handle.
4. Return the secret once after commit. Keep it in component memory with an explicit copy button and a privacy warning. Clear it on dismissal, tab hiding, navigation, sign-out or viewer change. Discard late results using the [viewer generation](../src/stores/viewer.ts#L13) and [stream key display pattern](../src/components/live/StreamSettings.btsx#L39). If the response is lost, let the owner find and revoke the token by metadata before replacing it.

### HTTP authorization and abuse controls

Register exact routes in [`convex/http.ts`](../convex/http.ts). Keep API credentials separate from Firebase sessions. Do not add a JWT provider, a generic function proxy or wildcard scopes. No direct messages, media uploads, private-content reads, moderation, payments or account administration.

- Accept one strictly validated `Authorization: Bearer` credential over HTTPS. Reject malformed, duplicate, oversized or query-string credentials. Verify opaque Bearer handling against the [Convex HTTP authentication path](https://docs.convex.dev/functions/http-actions#authentication) in isolated development before release. If it conflicts with JWT processing, select one dedicated redacted header instead. Never fall back to Firebase identity on these routes.
- Hash the credential in the HTTP action. Use an internal mutation for each operation to check the deployment gate, digest, revocation, server-time expiry, required scope and active allowlisted owner, then perform the operation in that transaction. Derive the actor solely from the token row. Never cache an authorization decision or expose a public function that accepts a digest as proof.
- Build the three-field `/me` response from the owner's profile. [`users.me`](../convex/users.ts#L20) includes the full account record and can return suspended users. Define explicit argument and return validators for new Convex functions.
- Bound header and body bytes before parsing, including requests without a trustworthy content length. Use the [existing rate limiter](../convex/lib/rateLimits.ts) for issuance, per-token and per-owner quotas. Add aggregate and invalid-credential throttling independent of failed business transactions, which roll back their quota charges. Avoid creating a limiter record for every unknown digest.
- Return `Cache-Control: no-store` on success and error. Use `400` for invalid input, a uniform `401` for unusable credentials, `403` for insufficient scope, `413` for oversized bodies and `429` with `Retry-After` for throttling. Keep errors generic. Log only operational metadata such as request ID, route, outcome and duration. Exclude credentials, digests, headers, bodies and one-time responses from logs, traces, analytics and error reports.

### Revocation, deletion and local storage

Revocation is idempotent and takes effect on the next request after commit. Require ownership even when revoking by token ID. Revoke outstanding tokens in the same transaction as [suspension or deletion](../convex/users/status.ts#L9) so reinstatement cannot revive them. Reject missing or inactive owners even if [scheduled deletion](../convex/users/deletion.ts#L64) is delayed. Use [bounded deletion batches](../convex/users/deletionRows.ts#L15) for tokens and future retry records. Cap retained rows and periodically remove expired or revoked entries.

After explicit approval, the owner stores the token in an owner-controlled secret store, or a permission-restricted, gitignored local environment file as `SUPERCRUSH_API_TOKEN`. Keep it out of browser storage, frontend builds, URLs, chat, Git, command arguments, terminal output and shell history. The client must check `/me` against the expected immutable account ID and stop on mismatch.

## Requirements before enabling publishing

Publishing stays disabled until the owner approves a separate release and all of the following pass review.

1. **Explicit grant.** Enforce a separate server-side publishing switch at issuance and on every write. Require a newly issued token with `profile:read` and explicitly selected `posts:write` so the client can verify the account. Keep read-only as the default. Disabling publishing must leave profile reads and interactive posting intact.
2. **Strict input.** Accept only a JSON object containing `text` and explicit `visibility` (`public`, `followers` or `private`). Force the text post type server-side. Reject extra fields, including author, media, status and role. Preserve the existing trimmed text, 2,000-code-point, hashtag and mention limits.
3. **One policy path.** Extract the body of [`posts.create`](../convex/posts.ts#L115) into a shared server helper. Keep `requireUser` on the Firebase entry point. The token entry point must authorize and create in one internal mutation. Preserve profile checks, spam detection, moderation, visibility and the shared ten-per-minute account quota across UI posts, API posts and reposts. Keep [`onPublished`](../convex/posts/video.ts#L50) effects, including counts, hashtags, mentions, notifications, feed fan-out, reel eligibility, link previews and share cards.
4. **Safe retries.** Require a bounded `Idempotency-Key` per authorized publication. The [spam check](../convex/lib/spam.ts#L3) allows a second identical submission. After authorization, look up the owner, operation and key. Atomically record a fingerprint of the validated text and visibility plus the resulting post ID with the write. A matching retry returns that ID without another post, quota charge or publication effects. Changed input returns `409`. Recheck authorization even on a replay. Set and document a bounded retention window before release. Reuse the same key for retries within that window and require manual reconciliation after it expires. A stolen bearer token can still submit new keys, so revocation and abuse limits remain essential.

## Verification and release gates

Astra 6.3 and the owner review the design before implementation. Future development checks include typechecking, unit and integration tests, a production build and browser verification with an isolated test account. Use the [Convex test harness](../convex/test/helpers.testing.ts#L44). Do not publish test posts in production.

| Gate | Required evidence |
|---|---|
| Pilot eligibility | Anonymous, wrong-provider, stale, missing-claim, suspended, unprofiled and non-allowlisted callers cannot issue. Concurrent issuance respects the cap. Direct write-scope requests fail and the POST route is absent. |
| Owner isolation | A second account cannot list or revoke the first account's tokens. A token cannot manage tokens. `/me` returns exactly the three allowed fields. Wrong deployment, copied rows, redirects and unexpected account IDs fail closed. |
| Lifecycle and UI | Test expiry at the boundary, revoke twice, suspension then reinstatement, deletion before and after purge, and disabled gates. Test loading, errors, copy, dismissal and late responses across account switches. Verify no raw secret persists or appears in logs or telemetry. |
| HTTP and abuse | Test malformed and conflicting credentials, Firebase JWTs, oversized and chunked bodies, repeated invalid attempts, throttling and safe error responses. Verify normal Firebase login and posting remain intact. |
| Publishing only | Reject read-only tokens, forged owners, media and missing visibility. Compare visibility, private accounts, blocks, mentions, spam, counts and feed effects against interactive posts. Verify the eleventh mixed post or repost in a minute is throttled. |
| Publishing races | Concurrent identical requests and a lost response produce one post and one set of effects. Changed text or visibility returns `409`. Revocation, suspension or deletion committed first prevents both writes and replay access. |

Require explicit owner approval for provisioning, deployment, token creation, pilot activation and later publishing activation. Verify the pilot in stages and confirm existing sign-in still works. Roll back by disabling publishing, issuance or all API access as needed, then revoke affected tokens. Keep Firebase authentication and owner revocation available throughout.
