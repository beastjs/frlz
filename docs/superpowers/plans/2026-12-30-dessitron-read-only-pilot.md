# Dessitron read-only API pilot implementation plan

**Status** — Steps 1–7 passed locally. The corrected development flow passed owner-operated Google issuance, a pinned read with issuance disabled and denial after revocation. Development is closed with zero active grants and both switches and the mapping absent. Broader rehearsal and production gates remain open. See the [validation record and rollback checklist](../../runbooks/api-token-pilot.md).

**Source** — [Revised scoped API token proposal](../../api-token-proposal.md). File paths below are relative to the repository root. New file names are suggestions.

## Pilot contract

The local assistant can confirm the identity of one designated account through `GET /api/v1/me`. A successful response contains exactly `userId`, `username` and `displayName`. The owner manages access in Account settings through Firebase. The only token scope is `profile:read`.

Exclude publishing, write scopes, post refactoring, retry records, uploads, generic API forwarding and additional accounts. Leave the existing composer and interactive sign-in flows intact. Publishing requires a [separate review and release](../../api-token-proposal.md#requirements-before-enabling-publishing).

| Server state | Issue | Use an existing valid token | Firebase owner lists or revokes own tokens |
|---|---|---|---|
| Access off or configuration missing | Deny | Deny | Allow |
| Owner removed from allowlist | Deny | Deny | Allow |
| Access on, issuance off, owner eligible | Deny | Allow | Allow |
| Both on, owner eligible | Require recent Google authentication | Allow | Allow |

The table assumes a signed-in, active owner with a claimed profile for management. Token requests always require an active owner with a profile. Deleted accounts cannot manage tokens. Suspension and deletion revoke existing grants.

## 1. Agree on policy and write the test matrix

- [x] Review the proposal and plan and read [the generated Convex guidelines](../../../convex/_generated/ai/guidelines.md) before backend work.
- [x] Use a five-minute Google sign-in window, one to seven whole days of validity and one active token per owner. Local pilot defaults follow.

| Limit | Local policy |
|---|---|
| Token name | 1–48 trimmed Unicode code points, no control characters |
| Retention | At most 10 rows per owner. Remove oldest inactive rows at capacity. Clean up seven days after expiry or revocation, up to 20 per hourly run. |
| HTTP | GET only, no body or parameters, up to 8,192 bytes of header names and values, one fixed-length credential |
| Issuance | 3 successful issues per owner per hour |
| Reads | 10 per token and 15 per owner per minute |
| Traffic | 120 total and 30 invalid attempts per deployment per minute, independent of guessed values |

- [x] Use [the existing test harness](../../../convex/test/helpers.testing.ts) with fake time, synthetic identities, stubbed deployment settings and deterministic test-only values. Include two owners, a staff account, a user without a profile and the same Firebase subject under another issuer. Mock external providers.
- [x] Start each step with failing tests for its cases below. Keep backend tests under `convex/**/*.test.ts` and frontend tests under `src/**/*.vitest.ts`.

**Acceptance** — Every row in the table has a positive or denial test as appropriate. Each agreed limit has tests at the boundary and immediately beyond it. Local checks require no real accounts or network services.

## 2. Define the deployment gates and storage

**Files** — `convex/convex.config.ts`, `convex/schema.ts`, new `convex/apiTokens/{schema,policy}.ts` and `policy.test.ts`.

- [x] Add typed, server-only settings for API access, issuance and one immutable owner ID. Default both switches off. Validate the ID against the deployment's users table. Never grant eligibility by username, email or staff role.
- [x] Define `api_tokens` with owner ID, name, digest, safe fingerprint, literal read scope, creation and expiry times and optional revocation time. Index digest, owner and cleanup deadline. Bound owner reads and retained rows. Refresh generated types through the project's local workflow without editing generated files by hand.
- [x] Share one digest routine between issuance and HTTP verification. Bind the full opaque token to a stable server-derived deployment identifier, such as the Convex cloud origin. Never take this identifier from the request host or client.

**Tests and acceptance** — Missing, malformed and disabled settings fail closed. Renaming a user leaves eligibility unchanged. Another user taking the old name gains nothing. The same synthetic credential produces different digests across deployments. A copied row cannot authorize in another deployment. No schema field stores the raw secret.

## 3. Implement Firebase-only management

**Files** — New `convex/apiTokens.ts`, `convex/apiTokens/management.test.ts` and private helpers. Reuse [auth helpers](../../../convex/lib/auth.ts), [profile lookup](../../../convex/profiles/view.ts) and [rate limits](../../../convex/lib/rateLimits.ts).

- [x] Expose an issuance action, metadata query and revocation mutation with explicit argument and return validators. Resolve the caller through verified `tokenIdentifier`. Accept a bounded label and lifetime for issuance. Fix the scope on the server. Reject extra fields, including owner IDs or scopes.
- [x] Check the verified Google sign-in provider and numeric Firebase `auth_time` in seconds. Reject future, missing or stale values. A recent ID token refresh alone is insufficient. Never accept client-supplied sign-in evidence.
- [x] Generate at least 256 bits with a secure random source inside the authenticated action. Pass only the digest and safe metadata to an internal mutation. In that transaction recheck identity, freshness, switches, profile, owner, active status, quota and one-active-token limit before inserting. Compute expiry on the server. Return the secret once, after commit.
- [x] List only the caller's bounded metadata and revocation handles. Check the row owner before any revoke, including repeats. Return the same failure for foreign and missing handles. Keep listing and revocation independent of issuance eligibility.

**Tests and acceptance** — Reject anonymous, password-only, stale-but-refreshed, unprofiled and non-allowlisted callers. Reject direct scope injection and overlong lifetimes. Two simultaneous issuances leave one active row. A lost response can be resolved by listing, revoking and replacing. A second owner cannot see or revoke the first owner's token. Repeat owner revocation succeeds. No list, error, database record or scheduled argument contains the secret.

## 4. Make revocation survive account changes

**Files** — `convex/users/status.ts`, `convex/users/deletionRows.ts`, `convex/crons.ts`, new `convex/apiTokens/cleanup.ts`. Extend `convex/users/deletion.test.ts` and `convex/moderation/admin.test.ts`.

- [x] Revoke active tokens in the same transaction that suspends or deletes an account. Use the shared status transition so both direct moderation and report resolution are covered.
- [x] Add owner-indexed token cleanup to the existing batched purge. Clean up token-specific limiter state and include owner quotas in the existing reset path. Schedule bounded expiry and revocation cleanup. Authorization must work even if cleanup stalls.

**Tests and acceptance** — Check just before expiry and exactly at expiry. Suspend and reinstate, then prove the old token stays invalid. Request deletion, delay external cleanup and verify immediate denial. Drain multiple batches with fake timers and confirm another owner's records survive. Repeat cleanup safely.

## 5. Add the sole HTTP operation

**Files** — `convex/http.ts`, `convex/lib/rateLimits.ts`, new `convex/apiTokens/{http,resolve}.ts` and `http.test.ts`.

- [x] Register only the exact GET route. Bound headers, reject request bodies and query parameters, and accept one well-formed opaque Bearer credential. Reject duplicate or conflicting credentials and Firebase JWTs. Hash inside the HTTP action. Never pass the raw credential to another function.
- [x] Use one internal mutation to look up the digest, verify switches, deployment, scope, revocation, expiry, current owner status, profile and allowlist, charge valid-request quotas and project the three response fields. Do not reuse the full [`users.me` result](../../../convex/users.ts#L20) or cache a grant.
- [x] Apply aggregate and invalid-attempt throttles with bounded keys. Ensure denied attempts count even if the business transaction fails. Return controlled denial results or charge independently. Never create a bucket for every guessed credential.
- [x] Set `Cache-Control: no-store` on all handled responses. Map invalid input to `400`, unusable credentials to a uniform `401`, insufficient scope to `403`, oversized bodies to `413` and throttling to `429` with `Retry-After`. Log only request ID, route, outcome and duration.

**Tests and acceptance** — Use `t.fetch` for the real router and handler-level fixtures for malformed transport input. Assert exact success keys, no account email, Firebase ID, roles or signed URLs, and no mutation of user content. Cover malformed, missing, unknown, revoked, expired and cross-deployment tokens, gate changes, quota exhaustion and recovery. The next request after a committed revoke fails. No POST endpoint exists, and API credentials grant no Firebase management access. Check success and failure logs with a synthetic secret marker.

## 6. Add the Account settings experience

**Files** — `src/views/AccountSettingsPage.btsx`, new `src/components/settings/ApiAccess.btsx`, `src/lib/auth/apiTokenReauth.ts` and matching `.vitest.ts` tests.

- [x] Show issuance only when the server reports eligibility. Preserve a management view for existing owners when issuance or access is off. Use [viewer-aware fresh queries](../../../src/lib/convex/hooks.ts#L115) for metadata. Leave account deletion usable if token controls fail.
- [x] Wrap Firebase same-account Google reauthentication outside generated files. Wait for Convex to receive the updated identity, cancel on viewer changes, and handle blocked popups, cancellations and stale claims. Never mint automatically after a redirect.
- [x] Show the fixed scope, expiry and privacy warning. Prevent duplicate submissions. Offer one-time display, explicit copy, dismissal and revocation. Follow [the existing secret display pattern](../../../src/components/live/StreamSettings.btsx#L39) and [viewer generation](../../../src/stores/viewer.ts). Drop late responses after hiding, dismissal, navigation, sign-out or account switch.

**Tests and acceptance** — Use mocked Firebase and Convex with the Octane test host. Check loading, errors, copy failure, expiry, revoke, lost response, rapid double-click and account switches during reauthentication and issuance. No secret reappears on remount or enters storage, URLs, toasts, analytics or console output. Keep the signed-out settings redirect covered by [Playwright](../../../e2e/navigation.spec.ts).

## 7. Verify the local client and run regression checks

- [x] Specify a single identity-check operation for the local client. Read `SUPERCRUSH_API_TOKEN` from an owner-controlled secret store or a restricted, ignored local file. Pin the HTTPS site origin and expected user ID independently of the response. Refuse redirects, arbitrary destinations and unexpected response shapes. Stop on ID mismatch.
- [x] With mocked transport, assert the only request is GET to the pinned path. Test redirects, host substitution, unexpected IDs, timeouts, throttling and safe errors. Verify no secret appears in command arguments, output, traces or frontend bundles.
- [x] After implementation, run focused Vitest suites, then `bun run check`, `bun run test` and `bun run test:e2e`. Verify the production build separately with approved isolated configuration. The normal build uses staging mode.

**Acceptance** — Record passing checks and any gaps without secrets. Existing Google and email sign-in, posting, settings and deletion remain functional. The [Playwright configuration](../../../playwright.config.ts) disables Firebase, so local browser success alone cannot certify real reauthentication.

### Local implementation notes

- The server reads `API_ACCESS_ENABLED`, `API_ISSUANCE_ENABLED` and `API_OWNER_ID`. Both switches require explicit lowercase values. An explicit `false` for issuance leaves existing reads available when access is enabled. Missing or malformed configuration denies issuance and use. No ID or deployment is built in.
- [Account settings](../../../src/components/settings/ApiAccess.btsx) offers one seven-day **Local assistant** token. Each creation prompts for same-account Google authentication in a popup. A short-lived Convex HTTP client sends the refreshed Firebase ID token directly on the issuance action. The normal socket stays attached to the existing session. A blocked or cancelled popup ends the attempt.
- [The identity client](../../../scripts/api-identity.mjs) accepts no command arguments. It expects `SUPERCRUSH_API_ORIGIN` and `SUPERCRUSH_USER_ID` in the owner's ignored `.env.api-pilot` file at the project root, readable only by its owner. `SUPERCRUSH_API_TOKEN` comes from the process environment or that same restricted file. The CLI prints only success or failure. No settings file was created. Only mocked transport was exercised.
- The installed Convex templates generated API and environment type declarations locally, retaining the existing component definitions. Development codegen in step 8 confirmed the declarations byte-for-byte.

### Local verification results

| Check | Observed result |
|---|---|
| `bun run test` | 1,378 Vitest, 16 Bun and 9 Node tests passed. Includes in-memory Convex routing, lifecycle, isolation and limiter tests, mocked Google reauthentication and Octane component tests. |
| `bun run check` | Both typechecks and the staging-mode build passed. |
| `bun run test:e2e` | 19 local Playwright tests passed, including the signed-out account settings guard. |
| Production-mode build | Passed with the synthetic configuration from `scripts/production.test.mjs` and no deployment flags. Both builds reported compiler hints in Octane dependencies. |
| Credential handling | No synthetic secret or digest appeared in captured application logs or error bodies. No token-shaped credentials, pilot server settings or private test marker were found in the built frontend artifacts. |

The signed-in UI and token flow were exercised with mocks. These results cover local checks only. See step 8 for hosted coverage and outstanding gates.

## 8. Verify and activate only after explicit approval

Obtain owner approval for the named environment, provisioning, deployment, credential creation and activation before the corresponding action.

- [x] **Disabled development backend.** Verified the reviewed delta, generated declarations and staging build. Deployed once to `dev:cool-cobra-150`. Verified generic unauthorized responses, signed-out behavior and the absence of a publishing route. Access and issuance remain off. No frontend was deployed.
- [ ] **Isolated development.** Use a dedicated test account. Staging and development [share Convex](../../../wrangler.jsonc#L16). Verify actual Google claim names, time units, same-account refresh and opaque Bearer handling. If JWT processing interferes, review one dedicated redacted header and repeat the tests before proceeding. Disable secret-bearing traces and recordings.
- [ ] **Rehearsal.** Exercise issue, identity check, disable issuance, disable all access, revoke and restore access. Check redacted logs, real concurrency and rejection after revocation. Confirm an ordinary account still signs in and cannot issue. Resolve any failed check before release.
- [ ] **Production pilot.** Release with switches off. Independently verify the production deployment and Dessitron's immutable ID. After approval, enable access and issuance only for that ID. The owner creates and stores the token, verifies the three-field response and disables issuance until replacement is needed.
- [ ] **Rollback.** Disable all API access and issuance on leakage, wrong-account results or unexpected access. Revoke affected tokens through Firebase settings. Confirm denial and normal interactive login before considering reactivation.

**Pilot accepted when** only Dessitron can use the production pilot, the client verifies the expected ID, revocation and rollback are demonstrated, and publishing remains unavailable. Record the environment, build revision, test outcomes and approvals without credentials or response bodies.
