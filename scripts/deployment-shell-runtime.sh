#!/usr/bin/env bash

print_deployment_usage() {
  cat <<EOF
Usage: scripts/deploy-remote.sh [options]

Options:
  --host USER@HOST          Remote SSH host (or set REMOTE_HOST).
  --key PATH                SSH private key (or set SSH_KEY).
  --dir PATH                Remote project directory (or set REMOTE_DIR).
  --service NAME            systemd service name. Default: $SERVICE_NAME
  --port PORT               Service port. Default: $PORT
  --run-tests               Force release checks before syncing.
  --skip-install            Skip npm install on the remote host.
  --delete                  Delete remote files that no longer exist locally (default).
  --no-delete               Preserve unmanaged remote files for emergency compatibility.
  --require-public          Fail deployment if http://PUBLIC_HOST:PORT/api/health is not reachable from this machine.
  --public-host HOST        Public health-check host (defaults to the SSH hostname).
  --skip-legal-domain-smoke Skip legal entry static asset smoke after deploy.
  --legal-domain-url URL    Public URL used for legal smoke (or set LEGAL_DOMAIN_URL, WIKI_PUBLIC_URL, or MCP_PUBLIC_URL).
  --legal-ui-smoke MODE     Run legal layout/preview UI smoke after deploy: auto, 1, or 0. Default: $LEGAL_UI_SMOKE
  --smoke-env-file PATH     Load local smoke env values such as WIKI_SMOKE_USERNAME/WIKI_SMOKE_PASSWORD.
                            Default: $SMOKE_ENV_FILE
  --force-backup            Force runtime state and Postgres backups for this deployment.
  -h, --help                Show this help.

Environment overrides are also supported: REMOTE_HOST, SSH_KEY, REMOTE_DIR,
SERVICE_NAME, PORT, RUN_TESTS, INSTALL_DEPS, REQUIRE_PUBLIC, PUBLIC_HOST,
LEGAL_DOMAIN_SMOKE, LEGAL_DOMAIN_URL, LEGAL_UI_SMOKE, SMOKE_ENV_FILE,
RSYNC_DELETE, MAX_REMOTE_DELETIONS, RELEASE_ATTESTATION_MAX_AGE_HOURS,
DEPLOY_BACKUP_MODE. DEPLOY_BACKUP_MODE defaults to auto and also accepts
always. DEPLOY_PREFLIGHT_BACKUP_RETENTION controls bounded retention before a
required backup and defaults to 1. DEPLOY_LOCK_WAIT_SECONDS controls how long a
deployment waits for the remote deployment lock. SSH_CONNECT_TIMEOUT_SECONDS,
SSH_SERVER_ALIVE_INTERVAL_SECONDS, SSH_SERVER_ALIVE_COUNT_MAX and
RSYNC_IO_TIMEOUT_SECONDS bound stalled deployment connections.
EOF
}

parse_deployment_args() {
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --host)
        REMOTE_HOST="$2"
        shift 2
        ;;
      --key)
        SSH_KEY="$2"
        shift 2
        ;;
      --dir)
        REMOTE_DIR="$2"
        shift 2
        ;;
      --service)
        SERVICE_NAME="$2"
        shift 2
        ;;
      --port)
        PORT="$2"
        shift 2
        ;;
      --run-tests)
        RUN_TESTS=force
        shift
        ;;
      --skip-install)
        INSTALL_DEPS=0
        shift
        ;;
      --delete)
        RSYNC_DELETE=1
        shift
        ;;
      --no-delete)
        RSYNC_DELETE=0
        shift
        ;;
      --require-public)
        REQUIRE_PUBLIC=1
        shift
        ;;
      --public-host)
        PUBLIC_HOST="$2"
        shift 2
        ;;
      --skip-legal-domain-smoke)
        LEGAL_DOMAIN_SMOKE=0
        shift
        ;;
      --legal-domain-url)
        LEGAL_DOMAIN_URL="$2"
        shift 2
        ;;
      --legal-ui-smoke)
        LEGAL_UI_SMOKE="$2"
        shift 2
        ;;
      --smoke-env-file)
        SMOKE_ENV_FILE="$2"
        shift 2
        ;;
      --force-backup)
        DEPLOY_BACKUP_MODE=always
        shift
        ;;
      -h|--help)
        print_deployment_usage
        exit 0
        ;;
      *)
        echo "Unknown option: $1" >&2
        usage >&2
        exit 2
        ;;
    esac
  done
}

log() {
  printf '\n[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"
}

fail() {
  echo "ERROR: $*" >&2
  exit 1
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "$1 is required"
}

load_smoke_env() {
  if [ -f "$SMOKE_ENV_FILE" ]; then
    set -a
    # shellcheck source=/dev/null
    . "$SMOKE_ENV_FILE"
    set +a
  fi
}

ssh_remote() {
  ssh "${SSH_OPTS[@]}" "$REMOTE_HOST" "$@"
}

remote_bash() {
  ssh "${SSH_OPTS[@]}" "$REMOTE_HOST" "${REMOTE_ENV[@]}" bash -s "$@"
}

DEPLOY_LOCK_HELD=0

release_deployment_lock() {
  if [ "$DEPLOY_LOCK_HELD" != "1" ]; then
    return
  fi
  remote_bash <<'REMOTE' || true
set -euo pipefail
if [ ! -d "$DEPLOY_LOCK_DIR" ]; then
  exit 0
fi
owner="$(cat "$DEPLOY_LOCK_DIR/token" 2>/dev/null || true)"
if [ "$owner" != "$DEPLOY_LOCK_TOKEN" ]; then
  echo "Deployment lock ownership changed; refusing to remove $DEPLOY_LOCK_DIR" >&2
  exit 0
fi
rm -f "$DEPLOY_LOCK_DIR/token" "$DEPLOY_LOCK_DIR/metadata" "$DEPLOY_LOCK_DIR/previous-release"
rmdir "$DEPLOY_LOCK_DIR"
REMOTE
  DEPLOY_LOCK_HELD=0
}

acquire_deployment_lock() {
  local deadline status
  deadline=$((SECONDS + DEPLOY_LOCK_WAIT_SECONDS))
  while true; do
    status="$(remote_bash <<'REMOTE'
set -euo pipefail
mkdir -p "$(dirname "$DEPLOY_LOCK_DIR")"
if mkdir "$DEPLOY_LOCK_DIR" 2>/dev/null; then
  printf '%s\n' "$DEPLOY_LOCK_TOKEN" > "$DEPLOY_LOCK_DIR/token"
  printf 'commit=%s\nstarted_at=%s\n' "$DEPLOY_COMMIT" "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" \
    > "$DEPLOY_LOCK_DIR/metadata"
  echo acquired
  exit 0
fi
owner="$(cat "$DEPLOY_LOCK_DIR/metadata" 2>/dev/null || echo unknown)"
printf 'busy:%s\n' "$owner"
REMOTE
)"
    if [ "$status" = "acquired" ]; then
      DEPLOY_LOCK_HELD=1
      echo "Remote deployment lock acquired: $DEPLOY_LOCK_TOKEN"
      return
    fi
    if [ "$SECONDS" -ge "$deadline" ]; then
      fail "timed out waiting for remote deployment lock: ${status#busy:}"
    fi
    echo "Waiting for remote deployment lock: ${status#busy:}"
    sleep 5
  done
}

verify_target_is_latest_main() {
  local latest_main
  latest_main="$(git ls-remote --exit-code origin "refs/heads/$DEPLOY_BRANCH" | awk 'NR == 1 { print $1 }')"
  [ -n "$latest_main" ] || fail "cannot resolve origin/$DEPLOY_BRANCH"
  [ "$latest_main" = "$DEPLOY_COMMIT" ] || fail \
    "stale deployment refused: target $DEPLOY_COMMIT is not latest origin/$DEPLOY_BRANCH $latest_main"
}
