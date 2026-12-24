#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

REMOTE_HOST="${REMOTE_HOST:-}"
SSH_KEY="${SSH_KEY:-}"
REMOTE_DIR="${REMOTE_DIR:-}"
SERVICE_NAME="${SERVICE_NAME:-enterprise-wiki.service}"
PORT="${PORT:-1234}"
RUN_TESTS="${RUN_TESTS:-auto}"
INSTALL_DEPS="${INSTALL_DEPS:-1}"
REQUIRE_PUBLIC="${REQUIRE_PUBLIC:-0}"
PUBLIC_HOST="${PUBLIC_HOST:-}"
LEGAL_DOMAIN_SMOKE="${LEGAL_DOMAIN_SMOKE:-auto}"
LEGAL_DOMAIN_URL="${LEGAL_DOMAIN_URL:-${WIKI_PUBLIC_URL:-${MCP_PUBLIC_URL:-}}}"
LEGAL_UI_SMOKE="${LEGAL_UI_SMOKE:-auto}"
SMOKE_ENV_FILE="${SMOKE_ENV_FILE:-$ROOT_DIR/.env.smoke.local}"
DEPLOY_BRANCH="main"
RSYNC_DELETE="${RSYNC_DELETE:-1}"
MAX_REMOTE_DELETIONS="${MAX_REMOTE_DELETIONS:-500}"
RELEASE_ATTESTATION_MAX_AGE_HOURS="${RELEASE_ATTESTATION_MAX_AGE_HOURS:-24}"
DEPLOY_BACKUP_MODE="${DEPLOY_BACKUP_MODE:-auto}"
DEPLOY_PREFLIGHT_BACKUP_RETENTION="${DEPLOY_PREFLIGHT_BACKUP_RETENTION:-1}"
DEPLOY_LOCK_WAIT_SECONDS="${DEPLOY_LOCK_WAIT_SECONDS:-7200}"
SSH_CONNECT_TIMEOUT_SECONDS="${SSH_CONNECT_TIMEOUT_SECONDS:-15}"
SSH_SERVER_ALIVE_INTERVAL_SECONDS="${SSH_SERVER_ALIVE_INTERVAL_SECONDS:-15}"
SSH_SERVER_ALIVE_COUNT_MAX="${SSH_SERVER_ALIVE_COUNT_MAX:-3}"
RSYNC_IO_TIMEOUT_SECONDS="${RSYNC_IO_TIMEOUT_SECONDS:-120}"

# shellcheck source=scripts/deployment-shell-runtime.sh
. "$ROOT_DIR/scripts/deployment-shell-runtime.sh"
parse_deployment_args "$@"

PUBLIC_HOST="${PUBLIC_HOST:-${REMOTE_HOST##*@}}"

SSH_OPTS=(
  -i "$SSH_KEY"
  -o BatchMode=yes
  -o StrictHostKeyChecking=accept-new
  -o ConnectTimeout="$SSH_CONNECT_TIMEOUT_SECONDS"
  -o ServerAliveInterval="$SSH_SERVER_ALIVE_INTERVAL_SECONDS"
  -o ServerAliveCountMax="$SSH_SERVER_ALIVE_COUNT_MAX"
)
printf -v RSYNC_SSH_COMMAND \
  'ssh -i %q -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=%q -o ServerAliveInterval=%q -o ServerAliveCountMax=%q' \
  "$SSH_KEY" \
  "$SSH_CONNECT_TIMEOUT_SECONDS" \
  "$SSH_SERVER_ALIVE_INTERVAL_SECONDS" \
  "$SSH_SERVER_ALIVE_COUNT_MAX"
REMOTE_ENV=(
  "REMOTE_DIR=$REMOTE_DIR"
  "SERVICE_NAME=$SERVICE_NAME"
  "PORT=$PORT"
  "INSTALL_DEPS=$INSTALL_DEPS"
)

# shellcheck source=scripts/deployment-release-runtime.sh
. "$ROOT_DIR/scripts/deployment-release-runtime.sh"
# shellcheck source=scripts/deployment-acceptance-runtime.sh
. "$ROOT_DIR/scripts/deployment-acceptance-runtime.sh"

log "Preflight"
require_command ssh
require_command rsync
require_command curl
require_command npm
require_command node
require_command git
[ -n "$REMOTE_HOST" ] || fail "Set REMOTE_HOST or pass --host USER@HOST"
[ -n "$SSH_KEY" ] || fail "Set SSH_KEY or pass --key PATH"
[ -n "$REMOTE_DIR" ] || fail "Set REMOTE_DIR or pass --dir PATH"
[ -f "$SSH_KEY" ] || fail "SSH key not found: $SSH_KEY"
[ -f package.json ] || fail "package.json not found in $ROOT_DIR"
[ -f package-lock.json ] || fail "package-lock.json not found in $ROOT_DIR"
[ -f start.sh ] || fail "start.sh not found in $ROOT_DIR"
[[ "$MAX_REMOTE_DELETIONS" =~ ^[0-9]+$ ]] || fail "MAX_REMOTE_DELETIONS must be a non-negative integer"
[[ "$RELEASE_ATTESTATION_MAX_AGE_HOURS" =~ ^[1-9][0-9]*$ ]] || fail "RELEASE_ATTESTATION_MAX_AGE_HOURS must be a positive integer"
[[ "$DEPLOY_BACKUP_MODE" =~ ^(auto|always)$ ]] || fail "DEPLOY_BACKUP_MODE must be auto or always"
[[ "$DEPLOY_PREFLIGHT_BACKUP_RETENTION" =~ ^(0|1)$ ]] || fail "DEPLOY_PREFLIGHT_BACKUP_RETENTION must be 0 or 1"
[[ "$DEPLOY_LOCK_WAIT_SECONDS" =~ ^[1-9][0-9]*$ ]] || fail "DEPLOY_LOCK_WAIT_SECONDS must be a positive integer"
[[ "$SSH_CONNECT_TIMEOUT_SECONDS" =~ ^[1-9][0-9]*$ ]] || fail "SSH_CONNECT_TIMEOUT_SECONDS must be a positive integer"
[[ "$SSH_SERVER_ALIVE_INTERVAL_SECONDS" =~ ^[1-9][0-9]*$ ]] || fail "SSH_SERVER_ALIVE_INTERVAL_SECONDS must be a positive integer"
[[ "$SSH_SERVER_ALIVE_COUNT_MAX" =~ ^[1-9][0-9]*$ ]] || fail "SSH_SERVER_ALIVE_COUNT_MAX must be a positive integer"
[[ "$RSYNC_IO_TIMEOUT_SECONDS" =~ ^[1-9][0-9]*$ ]] || fail "RSYNC_IO_TIMEOUT_SECONDS must be a positive integer"
[[ "$RUN_TESTS" =~ ^(auto|force|1)$ ]] || fail "production release checks cannot be skipped"
[[ "$LEGAL_DOMAIN_SMOKE" =~ ^(auto|0|1)$ ]] || fail "LEGAL_DOMAIN_SMOKE must be auto, 0, or 1"
[[ "$LEGAL_UI_SMOKE" =~ ^(auto|0|1)$ ]] || fail "LEGAL_UI_SMOKE must be auto, 0, or 1"

git fetch --quiet origin "$DEPLOY_BRANCH"
DEPLOY_COMMIT="$(git rev-parse HEAD)"
DEPLOY_REF="$(git symbolic-ref --quiet --short HEAD || true)"
ORIGIN_DEPLOY_REF="origin/$DEPLOY_BRANCH"
if [ -n "$(git status --porcelain --untracked-files=normal)" ]; then
  fail "working tree is not clean; production deployment requires an exact committed Git tree"
fi
if [ "$DEPLOY_REF" != "$DEPLOY_BRANCH" ]; then
  fail "production deployment requires branch '$DEPLOY_BRANCH'; current ref is '${DEPLOY_REF:-detached}'"
fi
git rev-parse --verify "$ORIGIN_DEPLOY_REF" >/dev/null 2>&1 \
  || fail "remote-tracking ref '$ORIGIN_DEPLOY_REF' is unavailable after fetch"
if [ "$(git rev-parse "$ORIGIN_DEPLOY_REF")" != "$DEPLOY_COMMIT" ]; then
  fail "HEAD must exactly equal '$ORIGIN_DEPLOY_REF' for production deployment"
fi
DEPLOY_LABEL="$DEPLOY_REF"
PACKAGE_LOCK_SHA256="$(node -e 'const fs=require("fs");const crypto=require("crypto");process.stdout.write(crypto.createHash("sha256").update(fs.readFileSync("package-lock.json")).digest("hex"))')"
REMOTE_ENV+=("DEPLOY_COMMIT=$DEPLOY_COMMIT" "DEPLOY_REF=$DEPLOY_LABEL" "PACKAGE_LOCK_SHA256=$PACKAGE_LOCK_SHA256")
DEPLOY_LOCK_TOKEN="${DEPLOY_COMMIT:0:12}-$$-$(date '+%s')"
DEPLOY_LOCK_DIR="$REMOTE_DIR/data/deploy-operation.lock"
RISK_PREFLIGHT_DIR="/tmp/enterprise-wiki-deployment-risk-$DEPLOY_LOCK_TOKEN"
REMOTE_RELEASES_DIR="$REMOTE_DIR/releases"
REMOTE_DEPENDENCIES_DIR="$REMOTE_DIR/dependencies"
REMOTE_RELEASE_TARGET="releases/$DEPLOY_COMMIT-$DEPLOY_LOCK_TOKEN"
REMOTE_RELEASE_DIR="$REMOTE_DIR/$REMOTE_RELEASE_TARGET"
REMOTE_CURRENT_LINK="$REMOTE_DIR/current"
REMOTE_DEPENDENCY_DIR="$REMOTE_DEPENDENCIES_DIR/$PACKAGE_LOCK_SHA256"
DEPLOY_RELEASE_ACTIVATED=0
DEPLOY_RELEASE_COMMITTED=0
REMOTE_ENV+=(
  "DEPLOY_LOCK_TOKEN=$DEPLOY_LOCK_TOKEN"
  "DEPLOY_LOCK_DIR=$DEPLOY_LOCK_DIR"
  "RISK_PREFLIGHT_DIR=$RISK_PREFLIGHT_DIR"
  "REMOTE_RELEASES_DIR=$REMOTE_RELEASES_DIR"
  "REMOTE_DEPENDENCIES_DIR=$REMOTE_DEPENDENCIES_DIR"
  "REMOTE_RELEASE_TARGET=$REMOTE_RELEASE_TARGET"
  "REMOTE_RELEASE_DIR=$REMOTE_RELEASE_DIR"
  "REMOTE_CURRENT_LINK=$REMOTE_CURRENT_LINK"
  "REMOTE_DEPENDENCY_DIR=$REMOTE_DEPENDENCY_DIR"
)
log "Deploying $DEPLOY_LABEL at $DEPLOY_COMMIT"

log "Checking remote connectivity"
ssh_remote "test -d '$REMOTE_DIR' && test -f '$REMOTE_DIR/start.sh'"
acquire_deployment_lock
cleanup_remote_preflight() {
  if [[ "$RISK_PREFLIGHT_DIR" == /tmp/enterprise-wiki-deployment-risk-* ]]; then
    ssh_remote "rm -rf '$RISK_PREFLIGHT_DIR'" >/dev/null 2>&1 || true
  fi
}
cleanup_deployment() {
  rollback_remote_release
  cleanup_remote_preflight
  release_deployment_lock
}
trap cleanup_deployment EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
verify_target_is_latest_main

if [ "$RUN_TESTS" != "force" ] && [ "$RUN_TESTS" != "1" ] && node scripts/release-check-attestation.mjs verify --max-age-hours "$RELEASE_ATTESTATION_MAX_AGE_HOURS"; then
  log "Reusing release checks for the verified Git tree"
else
  log "Running local release checks"
  npm run check:release
fi

log "Checking data consistency risk gates"
npm run risk:consistency:gate

PREVIOUS_PACKAGE_LOCK_SHA256="$(ssh_remote "if [ -L '$REMOTE_CURRENT_LINK' ] && [ -f '$REMOTE_CURRENT_LINK/package-lock.json' ]; then sha256sum '$REMOTE_CURRENT_LINK/package-lock.json' | cut -d' ' -f1; elif [ -f '$REMOTE_DIR/package-lock.json' ]; then sha256sum '$REMOTE_DIR/package-lock.json' | cut -d' ' -f1; fi")"
REMOTE_ENV+=("PREVIOUS_PACKAGE_LOCK_SHA256=$PREVIOUS_PACKAGE_LOCK_SHA256")

PREVIOUS_DEPLOY_COMMIT="$(remote_bash <<'REMOTE'
set -euo pipefail
cd "$REMOTE_DIR"
if [ -f .deployment-version.json ]; then
  node -e 'const fs=require("fs");const value=JSON.parse(fs.readFileSync(".deployment-version.json","utf8"));process.stdout.write(String(value.commit||""))'
fi
REMOTE
)"
has_deployment_changes() {
  if [ -z "$PREVIOUS_DEPLOY_COMMIT" ] || ! git cat-file -e "${PREVIOUS_DEPLOY_COMMIT}^{commit}" 2>/dev/null; then
    return 0
  fi
  ! git diff --quiet "$PREVIOUS_DEPLOY_COMMIT" "$DEPLOY_COMMIT" -- "$@"
}
LEGAL_ASSETS_CHANGED=0
LEGAL_UI_CHANGED=0
if has_deployment_changes index.html styles.css frontend assets/site-icon.png vendor/frontend-shell-bundle.js vendor/frontend-shell-bundle.meta.json; then
  LEGAL_ASSETS_CHANGED=1
fi
if has_deployment_changes \
  index.html \
  styles.css \
  frontend \
  assets/site-icon.png \
  legal-document \
  routes/api-route-contributions.js \
  routes/api-route-registry.js \
  scripts/ensure-postgres-schema.js \
  storage/postgres/legal-document \
  storage/postgres/migrations/postgres-schema-migration-registry.js \
  server/server-connector-api-services.js \
  server/server-crawler-storage-services.js \
  sql/postgres-legal-document.sql \
  vendor/frontend-shell-bundle.js \
  vendor/frontend-shell-bundle.meta.json \
  scripts/smoke-legal-document-domain.mjs \
  scripts/smoke-legal-document-layout.mjs \
  scripts/smoke-legal-document-preview.mjs; then
  LEGAL_UI_CHANGED=1
fi
if [ -z "$LEGAL_DOMAIN_URL" ] && {
  [ "$LEGAL_DOMAIN_SMOKE" = "1" ] || [ "$LEGAL_UI_SMOKE" = "1" ] ||
    { [ "$LEGAL_DOMAIN_SMOKE" = "auto" ] && [ "$LEGAL_ASSETS_CHANGED" = "1" ]; }
}; then
  fail "Set LEGAL_DOMAIN_URL or pass --legal-domain-url URL for legal smoke"
fi
echo "Post-deploy smoke scope: legal-assets=$LEGAL_ASSETS_CHANGED legal-ui=$LEGAL_UI_CHANGED"
ODR_RUNTIME_CHANGED=1
if [ -n "$PREVIOUS_DEPLOY_COMMIT" ] \
  && git cat-file -e "${PREVIOUS_DEPLOY_COMMIT}^{commit}" 2>/dev/null \
  && git diff --quiet "$PREVIOUS_DEPLOY_COMMIT" "$DEPLOY_COMMIT" -- \
    scripts/start-open-deep-research.sh \
    scripts/open-deep-research-systemd.mjs \
    vendor/open_deep_research; then
  ODR_RUNTIME_CHANGED=0
fi
REMOTE_ENV+=("ODR_RUNTIME_CHANGED=$ODR_RUNTIME_CHANGED")
if [ "$ODR_RUNTIME_CHANGED" = "1" ]; then
  echo "Open Deep Research runtime changed; active service will restart from its checkpoint."
else
  echo "Open Deep Research runtime unchanged; active service will keep running from its protected release."
fi
BACKUP_POLICY_ARGS=(
  --base-ref "$PREVIOUS_DEPLOY_COMMIT"
  --head-ref "$DEPLOY_COMMIT"
  --mode "$DEPLOY_BACKUP_MODE"
)
DATA_BACKUP_REQUIRED="$(node scripts/deployment-backup-policy.mjs "${BACKUP_POLICY_ARGS[@]}" --output required)"
DATA_BACKUP_REASON="$(node scripts/deployment-backup-policy.mjs "${BACKUP_POLICY_ARGS[@]}" --output reason)"
echo "Data backup policy: $DATA_BACKUP_REASON"
REMOTE_ENV+=("DATA_BACKUP_REQUIRED=$DATA_BACKUP_REQUIRED")
REMOTE_ENV+=("DEPLOY_PREFLIGHT_BACKUP_RETENTION=$DEPLOY_PREFLIGHT_BACKUP_RETENTION")

log "Checking projected remote disk usage"
ssh_remote "mkdir -p '$RISK_PREFLIGHT_DIR'"
rsync -azR \
  -e "ssh -i $SSH_KEY -o StrictHostKeyChecking=accept-new" \
  ops/ \
  shared/ \
  scripts/backup-retention.mjs \
  scripts/deployment-disk-risk-check.mjs \
  "$REMOTE_HOST:$RISK_PREFLIGHT_DIR/"
if [ "$DATA_BACKUP_REQUIRED" = "1" ] && [ "$DEPLOY_PREFLIGHT_BACKUP_RETENTION" = "1" ]; then
  log "Applying bounded backup retention before backup disk preflight"
fi
remote_bash <<'REMOTE'
set -euo pipefail
runtime_env_dir="$REMOTE_CURRENT_LINK"
if [ ! -d "$runtime_env_dir" ]; then
  runtime_env_dir="$REMOTE_DIR"
fi
cd "$runtime_env_dir"
if [ -f .env ]; then
  set -a
  # shellcheck source=/dev/null
  . ./.env
  set +a
fi
if [ "$DATA_BACKUP_REQUIRED" = "1" ] && [ "$DEPLOY_PREFLIGHT_BACKUP_RETENTION" = "1" ]; then
  node "$RISK_PREFLIGHT_DIR/scripts/backup-retention.mjs" \
    --apply \
    --project-dir "$REMOTE_DIR" \
    --operation-lock-token "$DEPLOY_LOCK_TOKEN"
fi
node "$RISK_PREFLIGHT_DIR/scripts/deployment-disk-risk-check.mjs" \
  --project-dir "$REMOTE_DIR" \
  --backup-required "$DATA_BACKUP_REQUIRED"
REMOTE
cleanup_remote_preflight

backup_remote_runtime_data_if_required

verify_target_is_latest_main
log "Syncing code to staged release $REMOTE_HOST:$REMOTE_RELEASE_DIR"
ssh_remote "mkdir -p '$REMOTE_RELEASE_DIR'"
REMOTE_LINK_DEST="$(ssh_remote "if [ -L '$REMOTE_CURRENT_LINK' ]; then readlink -f '$REMOTE_CURRENT_LINK'; else printf '%s' '$REMOTE_DIR'; fi")"
case "$REMOTE_LINK_DEST" in
  "$REMOTE_DIR"|"$REMOTE_RELEASES_DIR"/*) ;;
  *) fail "unsafe remote link-dest: $REMOTE_LINK_DEST" ;;
esac
rsync_args=(
  -az
  --timeout="$RSYNC_IO_TIMEOUT_SECONDS"
  --link-dest="$REMOTE_LINK_DEST"
  --exclude .git
  --exclude .git/
  --exclude .env
  --exclude ".env.backup-*"
  --exclude ".env*.local"
  --exclude .deployment-version.json
  --exclude node_modules
  --exclude node_modules/
  --exclude data/
  --exclude backups/
  --exclude tmp/
  --exclude outputs/
  --exclude output/
  --exclude .venv/
  --exclude .venv-crawl4ai/
  --exclude .venv-search/
  --exclude __pycache__/
  --exclude "*.pyc"
  --exclude vendor/open_deep_research/.langgraph_api/
  --exclude vendor/open_deep_research/open_deep_research.egg-info/
  --exclude "other doc/"
  --exclude /docs/images/
  --exclude /vendor/agentic-rag/
  --exclude /vendor/open_deep_research/tests/expt_results/
  --exclude "/vendor/open_deep_research/src/legacy/*.ipynb"
)
if [ "$RSYNC_DELETE" = "1" ]; then
  delete_preview="$(rsync "${rsync_args[@]}" --delete-delay --dry-run --itemize-changes -e "$RSYNC_SSH_COMMAND" ./ "$REMOTE_HOST:$REMOTE_RELEASE_DIR/")"
  delete_count="$(printf '%s\n' "$delete_preview" | awk '$1 == "*deleting" { count += 1 } END { print count + 0 }')"
  if [ "$delete_count" -gt "$MAX_REMOTE_DELETIONS" ]; then
    fail "staged release cleanup would delete $delete_count paths, above MAX_REMOTE_DELETIONS=$MAX_REMOTE_DELETIONS"
  fi
  echo "Staged release cleanup plan: $delete_count stale paths"
  rsync_args+=(--delete --max-delete="$MAX_REMOTE_DELETIONS")
fi
rsync "${rsync_args[@]}" -e "$RSYNC_SSH_COMMAND" ./ "$REMOTE_HOST:$REMOTE_RELEASE_DIR/"

log "Preparing and validating staged release"
prepare_remote_release

log "Atomically activating staged release"
activate_remote_release

log "Installing release-aware services and restarting API"
remote_bash <<'REMOTE'
set -euo pipefail
cd "$REMOTE_CURRENT_LINK"
if ! systemctl cat "$SERVICE_NAME" >/dev/null 2>&1; then
  echo "systemd service not found: $SERVICE_NAME" >&2
  exit 1
fi
mkdir -p data
touch data/deploy-worker-maintenance.lock
node scripts/enterprise-wiki-release-systemd.mjs \
  --project-dir "$REMOTE_CURRENT_LINK" \
  --commit "$DEPLOY_COMMIT" \
  --ref "$DEPLOY_REF" \
  --service "$SERVICE_NAME"
sudo systemctl daemon-reload
sudo systemctl restart "$SERVICE_NAME"
node scripts/legacy-governance-observe-systemd.mjs --install --project-dir "$REMOTE_CURRENT_LINK"
node scripts/wiki-jobs-cleanup-systemd.mjs --install --project-dir "$REMOTE_CURRENT_LINK"
node scripts/backup-retention-systemd.mjs --install --project-dir "$REMOTE_CURRENT_LINK"
node scripts/lightpanda-systemd.mjs --install --project-dir "$REMOTE_CURRENT_LINK"
lightpanda_healthy=0
for attempt in $(seq 1 20); do
  if curl -fsS --max-time 3 "http://127.0.0.1:9222/json/version" >/dev/null 2>&1; then
    lightpanda_healthy=1
    break
  fi
  sleep 1
done
if [ "$lightpanda_healthy" != "1" ]; then
  echo "Lightpanda did not become healthy on 127.0.0.1:9222" >&2
  systemctl status enterprise-wiki-lightpanda.service --no-pager -l || true
  journalctl -u enterprise-wiki-lightpanda.service -n 80 --no-pager || true
  exit 1
fi
echo "Lightpanda health ok"
node scripts/chromium-search-systemd.mjs --install --project-dir "$REMOTE_CURRENT_LINK"
odr_restart_args=()
if [ "$ODR_RUNTIME_CHANGED" = "1" ]; then
  odr_restart_args+=(--restart-if-active)
fi
set -a
# shellcheck source=/dev/null
. ./.env
set +a
node scripts/journald-retention-systemd.mjs --install
odr_local_enabled="$(node -e 'try{const u=new URL(process.env.OPEN_DEEP_RESEARCH_API_URL||"");process.stdout.write(["127.0.0.1","localhost","::1"].includes(u.hostname)?"1":"0")}catch{process.stdout.write("0")}')"
if [ "$odr_local_enabled" = "1" ]; then
  odr_restart_args+=(--start)
fi
node scripts/open-deep-research-systemd.mjs --install "${odr_restart_args[@]}" --project-dir "$REMOTE_CURRENT_LINK"
if [ "$odr_local_enabled" = "1" ]; then
  odr_healthy=0
  for attempt in $(seq 1 45); do
    if curl -fsS --max-time 5 "http://127.0.0.1:2024/ok" >/dev/null 2>&1; then
      odr_healthy=1
      break
    fi
    sleep 2
  done
  if [ "$odr_healthy" != "1" ]; then
    echo "Open Deep Research did not become healthy on 127.0.0.1:2024" >&2
    systemctl status open-deep-research.service --no-pager -l || true
    journalctl -u open-deep-research.service -n 80 --no-pager || true
    exit 1
  fi
  echo "Open Deep Research health ok"
fi
REMOTE

log "Waiting for remote service health and readiness"
remote_bash <<'REMOTE'
set -euo pipefail
cd "$REMOTE_CURRENT_LINK"
if ! node scripts/deployment-api-readiness-check.mjs \
  --base-url "http://127.0.0.1:$PORT" \
  --expected-commit "$DEPLOY_COMMIT" \
  --expected-ref "$DEPLOY_REF" \
  --runtime-unit wiki-api \
  --attempts 30 \
  --delay-ms 2000 \
  --timeout-ms 5000; then
  systemctl status "$SERVICE_NAME" --no-pager -l || true
  journalctl -u "$SERVICE_NAME" -n 80 --no-pager || true
  exit 1
fi
REMOTE

log "Resuming workers after API readiness check"
remote_bash <<'REMOTE'
set -euo pipefail
cd "$REMOTE_CURRENT_LINK"
worker_acceptance_since="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
restore_api_only() {
  local status="$?"
  trap - ERR
  echo "Worker resume failed; returning to API-only maintenance mode." >&2
  touch data/deploy-worker-maintenance.lock
  sudo systemctl restart "$SERVICE_NAME" || true
  exit "$status"
}
trap restore_api_only ERR
rm -f data/deploy-worker-maintenance.lock
sudo systemctl restart "$SERVICE_NAME"
REMOTE_DIR="$REMOTE_CURRENT_LINK" WORKER_ACCEPTANCE_SINCE="$worker_acceptance_since" bash scripts/remote-acceptance.sh
trap - ERR
REMOTE

run_deployment_post_smoke

log "Recording verified deployment version"
remote_bash <<'REMOTE'
set -euo pipefail
cd "$REMOTE_CURRENT_LINK"
node scripts/deployment-version-finalizer.mjs \
  --root-dir "$REMOTE_CURRENT_LINK" \
  --commit "$DEPLOY_COMMIT" \
  --ref "$DEPLOY_REF" \
  --base-url "http://127.0.0.1:$PORT"
cp .deployment-version.json "$REMOTE_DIR/.deployment-version.json"
previous_release="$(cat "$DEPLOY_LOCK_DIR/previous-release" 2>/dev/null || true)"
odr_active_release=""
odr_main_pid="$(systemctl show -p MainPID --value open-deep-research.service 2>/dev/null || true)"
if [[ "$odr_main_pid" =~ ^[1-9][0-9]*$ ]]; then
  odr_cwd="$(readlink -f "/proc/$odr_main_pid/cwd" 2>/dev/null || true)"
  case "$odr_cwd" in
    "$REMOTE_DIR"/releases/*)
      odr_release_path="${odr_cwd#"$REMOTE_DIR"/releases/}"
      odr_active_release="${odr_release_path%%/*}"
      ;;
  esac
fi
retention_args=(
  --configured-mode
  --lock-owned-by-deploy
  --project-dir "$REMOTE_DIR"
  --previous-release "$previous_release"
)
if [ -n "$odr_active_release" ]; then
  retention_args+=(--protected-release "releases/$odr_active_release")
fi
node scripts/deployment-artifact-retention.mjs "${retention_args[@]}"
REMOTE
mark_remote_release_committed

log "Deployment completed"
echo "Remote: $REMOTE_HOST:$REMOTE_DIR"
echo "Service: $SERVICE_NAME"
echo "URL: http://$PUBLIC_HOST:$PORT/"
if [ -n "$LEGAL_DOMAIN_URL" ]; then
  echo "Legal URL: ${LEGAL_DOMAIN_URL%/}/?view=legal"
fi
