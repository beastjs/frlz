# Super Crush production deployment

Production provisioning, deploy commands, and rollback commands require the owner's explicit approval for the named targets. Record the Cloudflare account and Worker, Convex deployment name, Firebase project ID, and Mux environment before making changes. Staging uses `supercrush-staging`, Convex `cool-cobra-150`, and the Firebase project configured for staging.

Wrangler's production environment targets the `supercrush-production` Worker in Cloudflare account `c23c4b0675fa2c6e7530e74e31bc17c5`.

## Provider setup

1. Create or select the separate Firebase project and register its web app. Enable the application's Email/Password and Google providers. In Firebase Authentication, add the production app hostname as an authorized domain. On the Google OAuth client, authorize the production origin and `https://<production-host>/__/auth/handler` as a redirect URI. The production Worker serves Firebase's Auth helper on that same origin to support redirect sign-in. [Firebase project separation](https://firebase.google.com/docs/projects/multiprojects) · [Same-origin Auth helpers](https://firebase.google.com/docs/auth/web/redirect-best-practices#proxy-requests-to-firebaseappcom)
2. In the Super Crush project's Convex dashboard, identify the deployment explicitly labeled **Production**. Record its exact name, cloud URL and site URL. If it has yet to be provisioned, get the owner's approval for the production target before creating it. [Convex production deployments](https://docs.convex.dev/production/overview)
3. Use a dedicated production Mux environment. Create its API credentials, signing key, and webhook to `https://<production-deployment>.convex.site/webhooks/mux`. Use the signing secret issued for that webhook. Scope the API credentials to the production environment. [Mux environment isolation](https://www.mux.com/docs/core/mux-fundamentals) · [Mux webhook setup](https://www.mux.com/docs/core/listen-for-webhooks)
4. Select a production R2 bucket and restrict its credentials to that bucket. Use an R2 CORS rule for the exact production origin with browser PUTs and their signed headers. Record the HTTPS virtual-hosted R2 origin seen in signed image URLs for CSP. [R2 browser CORS](https://developers.cloudflare.com/r2/buckets/cors/)

### Convex deployment variables

Set these on the explicit production deployment after approval. Use the dashboard or enter secrets through an approved secret store and CLI stdin.

| Variables | Value |
| --- | --- |
| `FIREBASE_PROJECT_ID` | Production Firebase project ID used by the browser build |
| `FIREBASE_SERVICE_ACCOUNT` | Production service-account JSON with Firebase Authentication user-deletion permission |
| `MUX_TOKEN_ID`, `MUX_TOKEN_SECRET` | API credentials scoped to the production Mux environment |
| `MUX_WEBHOOK_SECRET` | Signing secret for the production Convex webhook URL |
| `MUX_SIGNING_KEY_ID`, `MUX_SIGNING_PRIVATE_KEY` | Production Mux signing key pair |
| `APP_ORIGINS` | Exact production frontend origin for Mux direct video uploads |
| `R2_BUCKET`, `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | Production bucket coordinates and scoped credentials |
| `IMAGE_URL_SECRET` | Independently generated secret for image access tokens |

This release uses in-app notifications. Convex supplies its cloud and site URLs at runtime. Check the names on the named deployment with `convex env list --names-only --deployment <production-name>`. Verify the Firebase ID, upload origin, and bucket coordinates against the frontend configuration. [Convex environment variables](https://docs.convex.dev/production/environment-variables)

## Build and deploy

Run `bun run deploy` to build the production frontend and publish it to Cloudflare. Run `bun run deploy --dry-run` to validate the same build and Worker configuration locally. Deploy Convex separately when the backend changes.

1. From the release commit, copy `.env.production.example` to `.env.production` and fill in the public values. Use `CONVEX_DEPLOYMENT=prod:<production-name>` and set `PUBLIC_CONVEX_URL` to its matching cloud URL. Set `PRODUCTION_ORIGIN` to the hostname users will visit. The build derives the Firebase Auth domain from this origin. Keep the file local.
2. Run the local checks and prepare the Worker. The standard build uses Rsbuild's staging env mode. The preparation command reads `.env.production` separately, builds the production assets, and runs Wrangler with `--dry-run` using the same Firebase project ID.

   ```sh
   bun run check
   bun run test
   bun run prepare:production
   ```

   The production build reads the public release file in an isolated environment, scans the bundle, and generates `dist-production/_headers`. The Worker serves these headers on SPA assets and proxies the same-origin Firebase Auth helper paths. The CSP scopes the production Convex HTTPS and WebSocket URLs, Convex image route, R2 bucket, and the Firebase and Mux browser endpoints. Mux Player and the app use inline styles. Script evaluation stays restricted. [Cloudflare asset headers](https://developers.cloudflare.com/workers/static-assets/headers/) · [Mux CSP requirements](https://www.mux.com/docs/core/content-security-policy)
3. Record the current Cloudflare Worker version and backend Git commit. Confirm the production targets with the owner and get their explicit release approval. If the backend changed, deploy it from the verified release checkout before publishing the Worker.

   ```sh
   env -u CONVEX_DEPLOY_KEY -u CONVEX_DEPLOYMENT -u CONVEX_SELF_HOSTED_URL -u CONVEX_SELF_HOSTED_ADMIN_KEY \
     ./node_modules/.bin/convex deploy --env-file .env.production
   ```

   Share cards are drawn when a post changes. After the first deploy with stored cards, or one that raises `CARD_DESIGN` in `convex/posts/share.ts`, prepare the existing posts' cards once by running `posts/shareCardStore:prepareExisting` with `{"cursor":null}` on the named deployment. It draws about 40 a minute in the background.

   Run `bun run deploy` to publish the Worker with the Firebase project ID from the production build.

   [Convex deploy CLI](https://docs.convex.dev/cli/reference/deploy) · [Cloudflare Worker versions](https://developers.cloudflare.com/workers/versions-and-deployments/)
4. Check the final public URL and a directly loaded route such as `/creator/analytics` for the CSP response header. Verify email and Google sign-in with disposable production users, including a browser that blocks cross-site storage. Verify that a staging token is refused by the production backend. Upload an image and a video, run a short test broadcast, and validate the Mux webhook plus signed playback across the owner and spectator accounts. Open `/p/<post>/card.jpg` for a public photo post and a public video post and confirm each shows its generated card, then for a followers-only post and confirm the standard card. Confirm staging still points to its original Firebase and Convex targets.
5. Before opening beta access, record the smoke-test results and the open chat latency target from the [monitoring runbook](monitoring.md).

## Rollback

Get explicit approval for the production rollback and confirm the last-good version and commit. When clients and schema are compatible, roll back the Worker first using `wrangler rollback <last-good-version-id> --env production`, then redeploy the last-good Convex commit from a separate checkout using the verified production env file. A Worker rollback republishes an earlier version across its routes. Pages already open may still request assets from the newer version until they reload. [Cloudflare rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)

For a data or schema compatibility issue, preserve the current data and assess the backup, restore impact, and dependency order before changing traffic. A Convex code rollback does not restore database contents. A database restore is a separate owner-approved operation. Re-run the production and staging smoke checks after recovery. [Convex Backup & Restore](https://docs.convex.dev/database/backup-restore)
