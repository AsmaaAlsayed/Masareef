#!/usr/bin/env bash
# Deploys the build that is already in apps/api/dist and apps/web/dist: applies the pending database
# migrations, then uploads the Worker bundle and the web build as one version. It builds nothing,
# so what was tested is what runs. The pipeline runs it (.github/workflows/ci.yml); nothing is
# deployed from a laptop.
#
# Usage: infra/deploy.sh staging <commit-sha>
# Needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
wrangler="${WRANGLER:-node_modules/.bin/wrangler}"
bundle='apps/api/dist/index.js'

fail() {
  echo "deploy: $*" >&2
  exit 1
}

environment="${1:-}"
commit="${2:-}"
[[ "$environment" == staging ]] || fail "unknown environment '$environment'. Usage: infra/deploy.sh staging <commit-sha>"
[[ "$commit" =~ ^[0-9a-f]{40}$ ]] || fail "'$commit' is not a full commit SHA"

: "${CLOUDFLARE_API_TOKEN:?add it as a secret of the GitHub environment (see infra/README.md)}"
for file in "$bundle" apps/web/dist/index.html; do
  [[ -f "$file" ]] || fail "$file is missing: download the stored build of $commit first"
done
node infra/deploy-config.js "$environment" >/dev/null

# The configuration is always named: Wrangler would otherwise take the one nearest the bundle,
# apps/api/wrangler.jsonc, which is for local development.
settings=(--config infra/wrangler.jsonc --env "$environment")

# First the schema, then the code that needs it. Migrations are backward compatible, so the version
# still running keeps working if the deploy then fails.
"$wrangler" d1 migrations apply DB --remote "${settings[@]}"
"$wrangler" deploy "$bundle" --no-bundle "${settings[@]}" \
  --var "RELEASE:$commit" --tag "${commit:0:12}" --message "Commit $commit"
