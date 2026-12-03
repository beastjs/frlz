# Super Crush production security review

The release review covers the public Convex functions, provider authentication, the browser bundle, and the production Worker. Production provider wiring and live smoke results belong in the release record.

## Convex authorization

Start with an inventory, then inspect the caller and target check in each handler and the internal functions it delegates to. A grep identifies the entry points and candidate helpers.

```sh
rg -n 'export const .* = (query|mutation|action|httpAction)\(' convex -g '*.ts' -g '!**/*.test.ts' -g '!**/_generated/**'
rg -n 'requireUser\(|requireSignedIn\(|requireRole\(|getUserIdentity\(|sessionAccess\(|canViewPost\(|canViewPostWith\(' convex -g '*.ts' -g '!**/*.test.ts'
```

| Reviewed surface | Authorization evidence |
| --- | --- |
| Identity, account settings, and deletion | `convex/lib/auth.ts`, `convex/auth.config.ts`, and `convex/users.ts` derive identity from the Firebase token and Convex user row. Account writes and deletion operate on the caller. |
| Social graph, posts, feeds, search, comments, reactions, and reports | `convex/lib/visibility.ts`, `convex/posts/access.ts`, and `convex/moderation/reportTarget.ts` apply visibility, block, and target checks before returning or changing content. Owner and moderator actions add an ownership or role check. |
| Chat, playback, and presence | `convex/live/access.ts` supplies the session fence. Chat writes require an authenticated user. Anonymous heartbeat and leave calls use a validated tab token and session access check. |
| Creator analytics, stream keys, media, and notifications | `convex/analytics/reads.ts` checks creator ownership. Stream keys go through `streamForKeyAccess`. Upload reservation, confirmation, cancellation, and notification mutation paths check the caller and relevant asset or row. |
| Admin and scheduled operations | `convex/admin.ts` and `convex/moderation.ts` check staff or channel roles. Jobs and provider operations use internal function references. |
| Intentional public reads | Category metadata and follower counts are public. Public profile, feed, search, replay, chat, and live reads apply their documented visibility rules. Signed-out caller status queries return empty or neutral results. |
| HTTP entries | `/webhooks/mux` requires a verified provider signature. `/img/<id>` requires the relevant media access token for restricted images and redirects to an expiring R2 URL. Avatars, covers, and public broadcast thumbnails use the public image policy. |

## Provider secrets and playback

- `convex/live/webhooks.ts` verifies the raw body before enqueuing processing. The signature checker validates timestamp freshness and HMAC. The event path strips stream keys before recording payloads and deduplicates event IDs.
- `convex/live/providers/mux/service.ts` creates signed live streams, recordings, and uploads. Playback token issuance calls `playbackTarget` or `videoPlaybackTarget` for a fresh access check. Include denied access, replay, and an unsigned request to the production Mux playback ID in the release smoke tests.
- The production build scans its browser assets for provider secret markers, private-key material, and development identifiers. Verify that the Worker response carries the CSP. Public Firebase web configuration is expected in the bundle.

```sh
bun run build:production
rg --only-matching --no-filename '\bMUX_[A-Z_]+\b' dist-production/ | sort -u
```

The only expected match is Mux Player's bundled `MUX_ERROR` event name. Keep server credentials in the deployment secret store. Review provider endpoint checks and the known end-to-end chat latency result before inviting beta users. [Deploy and smoke-test runbook](deploy.md)
