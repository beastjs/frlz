# Dessitron read-only pilot release checklist

**Current gate** — The owner-operated development test passed and is closed. Both gates and the temporary mapping are absent, with zero active grants. No production release or activation is authorized.

See the [design](../api-token-proposal.md), [implementation plan and local results](../superpowers/plans/2026-12-30-dessitron-read-only-pilot.md) and [release procedure](deploy.md).

## Development checkpoint · 2026-12-30, 15:14:53 Manila

| Check | Observed result |
|---|---|
| Target | Convex project `re-up/freshpic`, `dev:cool-cobra-150`, shared with staging. Firebase project matched `freshpic-01`. |
| Before deployment | All 318 hosted hashes matched `cdbd92f`. The reviewed dry run passed schema checks with no index removals or auth provider changes. Deployment-aware codegen matched the reviewed declarations. |
| Backend | One typed deployment. All 327 hosted hashes matched the reviewed working tree. The 262 previous function specifications were unchanged. Seven additions brought the total to 269. |
| Added surface | Only `GET /api/v1/me` under `/api/`. Firebase management exposes `list`, `issue` and `revoke`. Only internal mutations can run `store`, `resolve` and `sweep`. No publishing or bearer write route. |
| Gates | `API_ACCESS_ENABLED`, `API_ISSUANCE_ENABLED` and `API_OWNER_ID` absent before and after. A boolean emptiness check found no token rows. |
| HTTP | No header, malformed Bearer and well-formed unknown synthetic Bearer each returned 404 before deployment and generic 401 with `Cache-Control: no-store` afterward. No reflected input or profile. |
| Firebase boundary | Anonymous `users.me` returned null before and after. Invalid synthetic authentication returned 401 on that query. Anonymous `apiTokens.list` returned `UNAUTHENTICATED`. |
| Frontend | Local staging build passed with Octane dependency hints. The artifact used the staging origin, development Convex URL and matching Firebase project. The pilot settings UI was present and the secret marker scan was clean. No Worker deployment. |

The deployed source was an uncommitted change on top of `cdbd92f`. The reviewed snapshot and checkout matched across 259 files under `convex/`. Their manifest SHA-256 was `e44be936465f94e41275b737f3a47479e7fddbd7f8cef135a6cfd29f9f68aa8c`. To reproduce it, hash the concatenation of sorted repository-relative paths, each followed by NUL, the lowercase hex SHA-256 of its file and LF.

The disabled handler exits before credential parsing. The HTTP results prove denial at this gate only. Real sign-in, enabled Bearer transport, hosted redaction and rollback remain unverified.

## Owner sign-in preflight · 2026-12-30

Open [Account settings on the local preview](http://localhost:5197/settings/account) in a fresh private window on the preview machine. Select **Continue with Google** and use an existing, isolated development account with a claimed profile. The app calls `users.ensureCurrent` during sign-in, which can create a row for a new identity. Stop if prompted to register or claim a username. Expect **Account** with no **Create token** button. Confirm arrival and separately approve any temporary development grant. Never send a password, Google code, session value or token.

The link is valid only while the verified loopback preview is running. If it stops, recheck the port, build and provider targets before signing in. Do not assume a later process on that port serves this build.

| Preflight | Evidence |
|---|---|
| Hosted development | All 325 module hashes plus schema and config matched again. The 269-entry function surface still has only the one API GET. Both switches and the mapping remained absent. The token table was empty. Anonymous GET returned generic 401 with no-store, `users.me` returned null and token listing was denied. |
| Preview | A separate staging-mode build served on loopback used only `cool-cobra-150` for Convex and `freshpic-01` for Firebase. The public Firebase project number matched the web app and sender. Its authorized domains included localhost and the configured Firebase Auth domain. |
| Browser fixture | A fresh Chromium context loaded the built Account route and redirected to sign-in with the destination preserved. Google was available. A simulated email session returned to Account with issuance hidden. A synthetic grant could be revoked with access disabled. Firebase requests and Convex sockets were intercepted locally throughout. |
| Focused tests | 149 Vitest and 9 Node tests passed, including recent Google claims, popup cancellation, account changes, late responses, ownership, expiry, revocation, limits and release checks. |
| Release review | Local production-mode build, bundle checks and Worker dry run passed in a separate directory using the synthetic release fixture. Octane dependency hints remained. No production provider or release target was validated. The pilot source includes untracked files, so a release from the current Git revision alone would omit it. |

## First owner-operated attempt · 2026-12-30

The owner reached Account settings on the local frontend. The signed-in profile link matched one active development user and the reverse profile lookup matched. Only that immutable ID was temporarily enabled. One authenticated issuance action returned `FORBIDDEN` before the storage mutation. Issuance was disabled first. Metadata showed zero rows, zero active and zero revoked. Access and the mapping were then removed. No credential required revocation.

The [issuance action](../../convex/apiTokens.ts) had checked `auth_time` on the projected identity. [Convex's OIDC mapping](https://github.com/get-convex/convex-backend/blob/main/crates/keybroker/src/broker.rs#L538-L626) forwards selected fields and additional claims. [The OIDC library](https://docs.rs/openidconnect/latest/src/openidconnect/id_token/mod.rs.html#223) treats `auth_time` as a separate standard field. The original fixture provided that field directly on the identity. This explains a reproducible denial. The hosted error did not distinguish individual failed checks and no session data was inspected.

The [local correction](../../convex/apiTokens/policy.ts) checks [Firebase's provider and authentication time](https://firebase.google.com/docs/reference/admin/node/firebase-admin.auth.decodedidtoken) on the same JWT that Convex authenticated, accessed only through [server request metadata](https://docs.convex.dev/api/modules/server#requestmetadata). The action and transaction independently match issuer, subject and project audience, enforce Google authentication within five minutes and deny missing or malformed metadata. No credential argument or login-time fallback was added. Settings distinguish a server refusal from a popup problem.

Local verification passed 1,381 Vitest, 16 Bun and 9 Node tests, both typechecks, backend bundling and an isolated staging-mode frontend build. These include a synthetic request whose projected identity lacks `auth_time`, negative claim and metadata cases and the settings error message.

## Corrective development deployment · 2026-12-30, 17:33:41 Manila

- The previous source manifest reproduced all 327 pre-update deployment hashes. Only `convex/apiTokens.ts`, `convex/apiTokens/policy.ts` and three backend test files changed under `convex/`. The decoder uses the already locked `jose` 6.2.18 as a direct dependency. The 15 changed bundles included shared chunk references. The schema, Firebase configuration, routes and cleanup schedule were unchanged.
- [Convex request metadata](https://docs.convex.dev/api/modules/server#requestmetadata) documents the same authenticated JWT as the identity and propagation to nested calls. Both the action and internal mutation require it. The update adds no credential arguments, logging or persistence. Synthetic action-to-mutation tests and 19 browser tests passed. The development dry run passed with no auth, schema, index or cron changes.
- One typed push to `dev:cool-cobra-150` matched all 327 reviewed hashes. The corrected source manifest SHA-256 is `346f4f5e001969471fe206abd15a39403a5271b798abb8ea3ac0527dc7fdc59d` using the method above. All 269 function specifications were unchanged. Only the identity GET exists under `/api/`.
- Both switches and the mapping remained absent and there were zero token rows. Missing, malformed and synthetic unknown credentials returned generic 401 and no-store. Anonymous `users.me` returned null, invalid authentication returned 401 and anonymous management remained denied.
- The local preview kept its origin and process. The updated assets were installed before switching the HTML entry point, retaining old hashed files for existing tabs. A fresh browser with simulated Firebase and Convex traffic confirmed the settings redirect, sign-in return, hidden issuance, disabled-access revocation and updated script. The owner's browser session was untouched.

## Owner-operated retest and closure · 2026-12-30, Manila time

The owner approved one temporary development grant. The signed-in profile, unique active owner, corrected hashes, empty grant table and absent gates were rechecked before mapping the account. These observations apply only to `dev:cool-cobra-150`.

| Time | Evidence |
|---|---|
| 17:37:13 | After owner-operated Google reauthentication, issuance and storage completed. The owner confirmed receipt. Metadata showed one active `profile:read` grant for the mapped owner with seven-day validity. |
| 17:40:09 | With access on and issuance explicitly off, the owner reported a successful pinned CLI check. The hosted identity GET returned 200. The client checks the expected ID and exact three-field response. |
| 17:41:08 | The owner revoked in Account settings. The hosted revocation event and sole grant's revocation time agreed. |
| 17:41:15 | Before access was disabled, the owner reported that repeating the check with the original credential failed. The hosted identity GET returned 401. This demonstrates revocation independently of the access switch. |
| 17:42:43 | Access was disabled first. Issuance was already off. After verifying one revoked grant and zero active grants, the temporary mapping and issuance setting were removed. All three settings were confirmed absent. Anonymous GET returned generic 401 with no-store. The exact owner-only pin file was removed. |

The scoped completion events showed no application log lines. No credentials, claims, identity values or response bodies are recorded here. The single revoked metadata row awaits scheduled cleanup. The gates were never reopened after closure.

Remaining hosted checks include a second ordinary account and email sign-in, failed or concurrent reauthentication attempts, one-time display clearing, throttling, natural expiry, cleanup timing and broader telemetry redaction. Live switch restoration and code rollback were not exercised. Any new test window needs coordination and explicit approval.

## Checklist for any further development rehearsal

1. [ ] **Owner sign-in.** With both gates off, use the reviewed local frontend pointed at the verified development backend. The owner signs in personally with an existing approved development account with a claimed profile. Confirm normal sign-in and settings work, issuance is unavailable and the signed-in user's immutable Convex ID matches the intended test account privately. Stop if the account or target is uncertain. Do not share credentials.
2. [ ] **Prepare the test.** Obtain separate approval for the development mapping, temporary gate changes and test issuance. Verify that headers, action results, secrets, digests and profiles stay out of logs, traces, replay tools and recordings. Pin the development site origin `https://cool-cobra-150.convex.site` and the independently verified ID in the owner's ignored, mode-0600 `.env.api-pilot`. Keep test secrets out of chat, shell arguments, screenshots and source control.
3. [ ] **Limit eligibility.** With access off and issuance explicitly `false`, map only the test user's Convex ID. Enable access, then briefly enable issuance. Confirm a second ordinary account can sign in but cannot issue, list another owner's metadata or revoke their grants. Check ordinary email and Google sign-in. Never use a role, email, handle or Firebase UID as the allowlist key.
4. [ ] **Exercise issuance.** The owner handles the same-account Google popup. Validate the verified Google provider and numeric `auth_time` in seconds within five minutes without recording raw claims. Reject stale, cancelled and mismatched attempts. Confirm concurrent attempts leave at most one active grant. Check one-time reveal and clearing on hide or dismissal. Revoke by metadata if the response is lost.
5. [ ] **Exercise reads.** Turn issuance off explicitly. Have the owner run `node scripts/api-identity.mjs` with private settings. Require the pinned ID and exactly `userId`, `username` and `displayName`. Confirm the valid grant still reads while replacement is denied. Reject malformed, unknown and Firebase credentials. Check rate limits and safe retries within an approved test window. Stop on unexpected JWT handling or leakage.
6. [ ] **Rehearse rollback.** Follow the procedure below. In the approved rehearsal only, restore access with issuance off and the same owner mapped. Confirm the revoked token still fails, then turn access off again. Verify expiry, bounded cleanup timing and redaction with isolated test data. Keep destructive account lifecycle tests in the local harness unless separately authorized.
7. [ ] **Close development.** Leave access and issuance disabled, remove the temporary mapping after revocation, discard local test credentials and confirm no active grants remain. Record only the target, revision, time, approvals, counts and outcomes. Do not preserve response bodies or identity details.

## Production readiness

- [ ] Resolve every failed or unverified rehearsal check. Review the exact release revision and rerun the release checks against that revision. Review authentication, ownership, expiry, revocation, deletion, throttling, logging and the absence of bearer writes.
- [ ] Independently verify the named production Convex target, Firebase project, Worker and origins. Record the previous production backend revision and Worker version. Review the production schema, indexes, auth and function delta. Development IDs and rollback revisions must stay in development.
- [ ] Obtain explicit approval for the named release. Follow the release procedure with access and issuance disabled. Verify generic denials, unchanged interactive authentication and no publishing route before requesting activation.
- [ ] Obtain separate approval for owner mapping, activation and issuance. Privately verify Dessitron's production Convex ID through the owner's session. Pin the production origin and ID independently. Limit eligibility to that ID. The owner handles reauthentication, one-time storage and identity verification. Disable issuance immediately after issuance and verify the read still succeeds.
- [ ] Keep publishing excluded. Any later write access requires the [separate publishing review and tests](../api-token-proposal.md#requirements-before-enabling-publishing).

## Rollback

1. On exposure, wrong identity, unexpected access or failed checks, confirm the affected deployment and follow its approved incident procedure. Set `API_ACCESS_ENABLED=false` first, then `API_ISSUANCE_ENABLED=false`. Disabling issuance alone leaves valid reads available.
2. Verify generic denial with a previously valid credential and confirm interactive Firebase sign-in still works. Revoke every affected grant through owner settings while access is off. Disabling access alone does not revoke grants. If revocation fails, keep both gates off and escalate.
3. Remove obsolete mappings and local credentials. Preserve only redacted evidence. Keep the revocation and cleanup paths available. Require a fresh review and approval before restoring access.
4. If code rollback is required, review the reverse schema, index, cron and data changes before an approved deployment. Preserve token data until revocation and cleanup are accounted for. Use the recorded baseline for that environment and verify normal authentication and denial again. The development baseline was verified by comparison only. No rollback deployment or live switch rehearsal was performed.
