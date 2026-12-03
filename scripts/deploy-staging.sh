#!/usr/bin/env bash
# Typecheck, build, test, then deploy dist/ to the supercrush-staging Worker.
# Requires a one-time `bunx wrangler login`.
set -euo pipefail
cd "$(dirname "$0")/.."

bun run check
bun run test
bunx wrangler deploy --env staging
