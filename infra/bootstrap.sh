#!/usr/bin/env bash
# Creates the Cloudflare resources that infra/wrangler.jsonc cannot: the D1 database and the R2
# buckets with their jurisdiction, and the rule that deletes backups after 30 days (ADR 0009,
# NFR-024). Safe to run again: it creates only what is missing and changes nothing that exists.
# The operator runs it once per environment; see infra/README.md, which also lists the settings
# that Wrangler has no command for (Always Use HTTPS, minimum TLS version).
#
# Usage: CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... infra/bootstrap.sh staging
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
wrangler="${WRANGLER:-$root/node_modules/.bin/wrangler}"
created=0

fail() {
  echo "bootstrap: $*" >&2
  exit 1
}

case "${1:-}" in
  staging) suffix='-staging' ;;
  *) fail "unknown environment '${1:-}'. Usage: infra/bootstrap.sh staging" ;;
esac
: "${CLOUDFLARE_ACCOUNT_ID:?set it to the id of the account to create the resources in}"

# The lists are read below, so they must not be coloured. What the create commands print is dropped:
# it suggests configuration that infra/wrangler.jsonc already has, or leaves out on purpose.
export WRANGLER_SEND_METRICS=false NO_COLOR=1 FORCE_COLOR=0

database="masareef$suffix"
downloads="masareef-downloads$suffix"
backups="masareef-backups$suffix"
rule='expire-after-30-days'
rule_action='Expire objects after 30 days'

# Every list is read in a plain assignment, so a failed command (no network, wrong token) stops the
# script instead of looking like a missing resource.

# Prints "<uuid> <jurisdiction>" of $database, or nothing when it does not exist.
find_database() {
  node -e '
    const [name, list] = process.argv.slice(1);
    const found = JSON.parse(list).find((database) => database.name === name);
    if (found) console.log(found.uuid, "jurisdiction" in found ? found.jurisdiction : "unreported");
  ' "$database" "$1"
}

databases="$("$wrangler" d1 list --json)"
found="$(find_database "$databases")"
if [[ -z "$found" ]]; then
  "$wrangler" d1 create "$database" --jurisdiction eu --update-config=false >/dev/null
  created=$((created + 1))
  echo "created: D1 database $database"
  databases="$("$wrangler" d1 list --json)"
  found="$(find_database "$databases")"
  [[ -n "$found" ]] || fail "the D1 database $database was created but is not listed yet; run this again"
else
  echo "exists: D1 database $database"
fi
read -r database_id jurisdiction <<<"$found"
case "$jurisdiction" in
  eu) ;;
  unreported)
    echo "bootstrap: Wrangler did not report the jurisdiction of $database; check in the dashboard that it is EU" >&2
    ;;
  *)
    fail "the D1 database $database has jurisdiction '$jurisdiction', not 'eu'. It cannot be changed" \
      "after creation: if the database holds nothing you need, delete it and run this again"
    ;;
esac

# ensure_bucket <name> [--jurisdiction eu]: each jurisdiction has its own list of buckets.
ensure_bucket() {
  local name="$1" listing
  shift
  listing="$("$wrangler" r2 bucket list "$@")"
  if grep -Eq "^name: +$name\$" <<<"$listing"; then
    echo "exists: R2 bucket $name"
  else
    "$wrangler" r2 bucket create "$name" "$@" --update-config=false >/dev/null
    created=$((created + 1))
    echo "created: R2 bucket $name"
  fi
}

ensure_bucket "$downloads"
ensure_bucket "$backups" --jurisdiction eu

rules="$("$wrangler" r2 bucket lifecycle list "$backups" --jurisdiction eu)"
existing_rule="$(grep -A 3 -E "^name: +$rule\$" <<<"$rules" || true)"
if [[ -z "$existing_rule" ]]; then
  # --force: the rule is meant for every object, so the question about the empty prefix is moot.
  "$wrangler" r2 bucket lifecycle add "$backups" "$rule" --expire-days 30 --jurisdiction eu --force >/dev/null
  created=$((created + 1))
  echo "created: lifecycle rule $rule on $backups"
elif grep -Eq '^enabled: +Yes$' <<<"$existing_rule" &&
  grep -Eq '^prefix: +\(all prefixes\)$' <<<"$existing_rule" &&
  grep -Eq "^action: +$rule_action\$" <<<"$existing_rule"; then
  echo "exists: lifecycle rule $rule on $backups"
else
  fail "the lifecycle rule $rule on $backups is not '$rule_action' for all prefixes. Remove it with" \
    "'wrangler r2 bucket lifecycle remove' and run this again"
fi

echo
echo "Done: $created created."
echo "D1 database id of $database, for infra/wrangler.jsonc: $database_id"
