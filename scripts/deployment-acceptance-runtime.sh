#!/usr/bin/env bash

backup_remote_runtime_data_if_required() {
  if [ "$DATA_BACKUP_REQUIRED" != "1" ]; then
    log "Skipping runtime data backup"
    return
  fi
  log "Backing up remote runtime data"
  remote_bash <<'REMOTE'
set -euo pipefail
cd "$REMOTE_DIR"
mkdir -p data backups/deploy
if [ -f data/state.json ]; then
  stamp="$(date '+%Y%m%d-%H%M%S')"
  cp data/state.json "backups/deploy/state-$stamp.json"
  echo "state backup: backups/deploy/state-$stamp.json"
else
  echo "state backup skipped: data/state.json missing"
fi
command -v pg_dump >/dev/null 2>&1 || {
  echo "pg_dump is required for a data-sensitive production deployment" >&2
  exit 1
}
command -v pg_restore >/dev/null 2>&1 || {
  echo "pg_restore is required to verify the production deployment backup" >&2
  exit 1
}
set -a
# shellcheck source=/dev/null
. ./.env
set +a
[ -n "${DATABASE_URL:-}" ] || {
  echo "DATABASE_URL is required for a data-sensitive production deployment" >&2
  exit 1
}
stamp="${stamp:-$(date '+%Y%m%d-%H%M%S')}"
postgres_backup="backups/deploy/postgres-$stamp.dump"
pg_dump --format=custom --no-owner --file="$postgres_backup" "$DATABASE_URL"
pg_restore --list "$postgres_backup" >/dev/null
sha256sum "$postgres_backup" > "$postgres_backup.sha256"
echo "postgres backup: $postgres_backup"
REMOTE
}

run_deployment_post_smoke() {
  log "Checking public health endpoint"
  local public_url="http://$PUBLIC_HOST:$PORT/api/health"
  if curl -fsS --max-time 8 "$public_url" >/tmp/enterprise-wiki-public-health.json; then
    node -e 'const fs=require("fs"); const j=JSON.parse(fs.readFileSync("/tmp/enterprise-wiki-public-health.json","utf8")); if(!j.ok) process.exit(1); process.stdout.write(`public api health: ${j.ok} ${j.time || ""}\n`);'
  else
    if [ "$REQUIRE_PUBLIC" = "1" ]; then
      fail "public health check failed: $public_url"
    fi
    echo "WARN: public health check failed: $public_url"
    echo "      Remote local health is OK; check cloud firewall/security group if browser access fails."
  fi

  if [ "$LEGAL_DOMAIN_SMOKE" = "1" ] || { [ "$LEGAL_DOMAIN_SMOKE" = "auto" ] && [ "$LEGAL_ASSETS_CHANGED" = "1" ]; }; then
    log "Checking legal domain frontend assets"
    WIKI_LEGAL_DOMAIN_SMOKE_URL="$LEGAL_DOMAIN_URL" npm run smoke:legal-domain -- --asset-only
  else
    echo "Legal domain asset smoke skipped: no relevant deployed changes."
  fi

  load_smoke_env
  local run_legal_ui_smoke=0
  if [ "$LEGAL_UI_SMOKE" = "1" ] || { [ "$LEGAL_UI_SMOKE" = "auto" ] && [ "$LEGAL_UI_CHANGED" = "1" ]; }; then
    run_legal_ui_smoke=1
  fi
  if [ "$run_legal_ui_smoke" = "1" ]; then
    if [ -n "${WIKI_SMOKE_USERNAME:-}" ] && [ -n "${WIKI_SMOKE_PASSWORD:-}" ]; then
      [ -n "$LEGAL_DOMAIN_URL" ] || fail "Set LEGAL_DOMAIN_URL or pass --legal-domain-url URL for legal UI smoke"
      log "Checking legal document layout and preview on public domain"
      WIKI_SMOKE_URL="$LEGAL_DOMAIN_URL" npm run smoke:legal-document-layout
      WIKI_SMOKE_URL="$LEGAL_DOMAIN_URL" npm run smoke:legal-document-preview
    elif [ "$LEGAL_UI_SMOKE" = "1" ]; then
      fail "legal UI smoke requires WIKI_SMOKE_USERNAME and WIKI_SMOKE_PASSWORD"
    else
      echo "Legal UI smoke skipped: WIKI_SMOKE_USERNAME/WIKI_SMOKE_PASSWORD not configured."
    fi
  else
    echo "Legal UI smoke skipped: no relevant deployed changes."
  fi
}
