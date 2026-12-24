#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

PORT="${PORT:-1234}"
export PORT
mkdir -p data

START_LOCK_FILE="$ROOT_DIR/data/enterprise-wiki-start.lock"
WORKER_MAINTENANCE_LOCK_FILE="${WORKER_MAINTENANCE_LOCK_FILE:-$ROOT_DIR/data/worker-maintenance.lock}"
DEPLOY_WORKER_MAINTENANCE_LOCK_FILE="${DEPLOY_WORKER_MAINTENANCE_LOCK_FILE:-$ROOT_DIR/data/deploy-worker-maintenance.lock}"
if command -v flock >/dev/null 2>&1; then
  exec 9>"$START_LOCK_FILE"
  if ! flock -n 9; then
    echo "enterprise-wiki is already running via another start.sh process." >&2
    exit 1
  fi
fi

if [ -z "${INTERNAL_API_TOKEN:-}" ]; then
  INTERNAL_API_TOKEN_FILE="${INTERNAL_API_TOKEN_FILE:-$ROOT_DIR/data/internal-api-token}"
  if [ -f "$INTERNAL_API_TOKEN_FILE" ]; then
    INTERNAL_API_TOKEN="$(tr -d '\r\n' < "$INTERNAL_API_TOKEN_FILE")"
  else
    INTERNAL_API_TOKEN="$(node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex') + '\n')")"
    printf '%s\n' "$INTERNAL_API_TOKEN" > "$INTERNAL_API_TOKEN_FILE"
    chmod 600 "$INTERNAL_API_TOKEN_FILE" >/dev/null 2>&1 || true
  fi
fi
export INTERNAL_API_TOKEN

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is required but was not found in PATH." >&2
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "node_modules is missing. Run 'npm install' in $ROOT_DIR first." >&2
  exit 1
fi

if [ ! -f vendor/tiptap-company-intro-editor.js ]; then
  echo "Building Tiptap editor bundle..."
  npm run build:tiptap
fi

echo "Starting enterprise-wiki..."
echo "URL: http://localhost:${PORT}"

env_setting() {
  local name="$1"
  if [ -n "${!name:-}" ]; then
    printf '%s' "${!name}"
    return 0
  fi
  if [ -f "$ROOT_DIR/.env" ]; then
    node -e "
const fs = require('fs');
const name = process.argv[1];
const file = process.argv[2];
let value = '';
try {
  for (const line of fs.readFileSync(file, 'utf8').split(/\\r?\\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
    const index = trimmed.indexOf('=');
    if (trimmed.slice(0, index).trim() !== name) continue;
    value = trimmed.slice(index + 1).trim().replace(/^['\"]|['\"]$/g, '');
  }
} catch {}
process.stdout.write(value);
" "$name" "$ROOT_DIR/.env"
  fi
}

is_enabled() {
  local name="$1"
  local value
  value="$(env_setting "$name")"
  [ "${value:-1}" != "0" ]
}

is_explicitly_enabled() {
  local value
  value="$(env_setting "$1")"
  [ "${value:-0}" = "1" ]
}

validate_ingest_worker_owners() {
  local ingest_enabled="0"
  local content_enabled="0"
  local maintenance_enabled="0"
  is_enabled "INGEST_WORKER_ENABLED" && ingest_enabled="1"
  is_explicitly_enabled "CONTENT_WORKER_ENABLED" && content_enabled="1"
  is_explicitly_enabled "KNOWLEDGE_MAINTENANCE_JOB_WORKER_ENABLED" && maintenance_enabled="1"
  node -e '
const {
  validateIngestWorkerOwnershipConfig,
  validateServerJobOwnershipConfig
} = require("./scripts/runtime-unit-worker-config.js");
validateIngestWorkerOwnershipConfig({
  ingestEnabled: process.argv[1] === "1",
  ingestMode: process.argv[2] || "legacy",
  contentWorkerEnabled: process.argv[3] === "1",
  maintenanceJobWorkerEnabled: process.argv[4] === "1"
});
validateServerJobOwnershipConfig({
  ingestEnabled: process.argv[1] === "1",
  ingestMode: process.argv[2] || "legacy",
  contentWorkerEnabled: process.argv[3] === "1",
  maintenanceJobWorkerEnabled: process.argv[4] === "1",
  serverRecoveryMode: process.argv[5] || "legacy"
});
' "$ingest_enabled" "$(env_setting "INGEST_WORKER_RUNTIME_UNIT")" "$content_enabled" "$maintenance_enabled" \
  "$(env_setting "SERVER_PERSISTED_JOB_RECOVERY_MODE")"
}

validate_report_delivery_owners() {
  node -e '
const { validateReportDeliveryConfig } = require("./scripts/runtime-unit-worker-config.js");
validateReportDeliveryConfig({
  durableDeliveryEnabled: process.argv[1] === "1" || process.argv[2] === "1",
  publicationDispatcherEnabled: process.argv[3] === "1",
  reportDeliveryWorkerEnabled: process.argv[4] === "1"
});
' "$(env_setting "WEEKLY_FINANCING_DURABLE_DELIVERY_ENABLED")" \
  "$(env_setting "MONTHLY_FINANCING_DURABLE_DELIVERY_ENABLED")" \
  "$(env_setting "ENTRY_PUBLICATION_DURABLE_CONSUMERS_ENABLED")" \
  "$(env_setting "REPORT_DELIVERY_WORKER_ENABLED")"
}

validate_report_scheduler_owner() {
  local compatibility_enabled="0"
  local target_enabled="0"
  local delivery_worker_enabled="0"
  is_enabled "FINANCING_REPORT_WORKER_ENABLED" && compatibility_enabled="1"
  is_explicitly_enabled "REPORT_DELIVERY_SCHEDULER_ENABLED" && target_enabled="1"
  is_explicitly_enabled "REPORT_DELIVERY_WORKER_ENABLED" && delivery_worker_enabled="1"
  node -e '
const { validateReportSchedulerOwnershipConfig } = require("./scripts/runtime-unit-worker-config.js");
validateReportSchedulerOwnershipConfig({
  compatibilityWorkerEnabled: process.argv[1] === "1",
  targetSchedulerEnabled: process.argv[2] === "1",
  reportDeliveryWorkerEnabled: process.argv[3] === "1",
  durableScheduleEnabled: process.argv[4] === "1"
});
' "$compatibility_enabled" "$target_enabled" "$delivery_worker_enabled" \
  "$(env_setting "FINANCING_REPORT_DURABLE_SCHEDULE_ENABLED")"
}

validate_entry_presentation_owner() {
  local compatibility_enabled="0"
  local content_capability_enabled="0"
  local content_worker_active="0"
  is_enabled "ENTRY_PRESENTATION_WORKER_ENABLED" && compatibility_enabled="1"
  is_explicitly_enabled "CONTENT_ENTRY_PRESENTATION_ENABLED" && content_capability_enabled="1"
  if is_explicitly_enabled "CONTENT_WORKER_ENABLED"; then
    content_worker_active="1"
  elif is_enabled "INGEST_WORKER_ENABLED" && [ "$(env_setting "INGEST_WORKER_RUNTIME_UNIT")" = "content-worker" ]; then
    content_worker_active="1"
  fi
  node -e '
const { validatePresentationWorkerOwnershipConfig } = require("./scripts/runtime-unit-worker-config.js");
validatePresentationWorkerOwnershipConfig({
  compatibilityWorkerEnabled: process.argv[1] === "1",
  contentCapabilityEnabled: process.argv[2] === "1",
  contentWorkerActive: process.argv[3] === "1"
});
' "$compatibility_enabled" "$content_capability_enabled" "$content_worker_active"
}

validate_industry_document_owner() {
  local compatibility_enabled="0"
  local content_capability_enabled="0"
  local content_worker_active="0"
  is_enabled "INDUSTRY_DOCUMENT_WORKER_ENABLED" && compatibility_enabled="1"
  is_explicitly_enabled "CONTENT_INDUSTRY_DOCUMENT_ENABLED" && content_capability_enabled="1"
  if is_explicitly_enabled "CONTENT_WORKER_ENABLED"; then
    content_worker_active="1"
  elif is_enabled "INGEST_WORKER_ENABLED" && [ "$(env_setting "INGEST_WORKER_RUNTIME_UNIT")" = "content-worker" ]; then
    content_worker_active="1"
  fi
  node -e '
const { validateIndustryDocumentWorkerOwnershipConfig } = require("./scripts/runtime-unit-worker-config.js");
validateIndustryDocumentWorkerOwnershipConfig({
  compatibilityWorkerEnabled: process.argv[1] === "1",
  contentCapabilityEnabled: process.argv[2] === "1",
  contentWorkerActive: process.argv[3] === "1"
});
' "$compatibility_enabled" "$content_capability_enabled" "$content_worker_active"
}

validate_person_duplicate_owner() {
  local compatibility_enabled="0"
  local target_enabled="0"
  local maintenance_enabled="0"
  is_enabled "PERSON_DUPLICATE_JUDGE_WORKER_ENABLED" && compatibility_enabled="1"
  is_explicitly_enabled "KNOWLEDGE_MAINTENANCE_PERSON_DUPLICATE_ENABLED" && target_enabled="1"
  if [ "$(env_setting "ENTRY_PUBLICATION_DURABLE_CONSUMERS_ENABLED")" = "1" ] \
    || is_explicitly_enabled "KNOWLEDGE_MAINTENANCE_SCHEDULER_WORKER_ENABLED" \
    || is_explicitly_enabled "KNOWLEDGE_MAINTENANCE_PERSON_DUPLICATE_ENABLED"; then
    maintenance_enabled="1"
  fi
  node -e '
const { validatePersonDuplicateWorkerOwnershipConfig } = require("./scripts/runtime-unit-worker-config.js");
validatePersonDuplicateWorkerOwnershipConfig({
  compatibilityWorkerEnabled: process.argv[1] === "1",
  targetCapabilityEnabled: process.argv[2] === "1",
  maintenanceWorkerEnabled: process.argv[3] === "1"
});
' "$compatibility_enabled" "$target_enabled" "$maintenance_enabled"
}

validate_wiki_lint_owner() {
  local compatibility_enabled="0"
  local target_enabled="0"
  local maintenance_enabled="0"
  is_enabled "WIKI_LINT_WORKER_ENABLED" && compatibility_enabled="1"
  is_explicitly_enabled "KNOWLEDGE_MAINTENANCE_WIKI_LINT_ENABLED" && target_enabled="1"
  if [ "$(env_setting "ENTRY_PUBLICATION_DURABLE_CONSUMERS_ENABLED")" = "1" ] \
    || is_explicitly_enabled "KNOWLEDGE_MAINTENANCE_SCHEDULER_WORKER_ENABLED" \
    || is_explicitly_enabled "KNOWLEDGE_MAINTENANCE_PERSON_DUPLICATE_ENABLED" \
    || is_explicitly_enabled "KNOWLEDGE_MAINTENANCE_WIKI_LINT_ENABLED"; then
    maintenance_enabled="1"
  fi
  node -e '
const { validateWikiLintWorkerOwnershipConfig } = require("./scripts/runtime-unit-worker-config.js");
validateWikiLintWorkerOwnershipConfig({
  compatibilityWorkerEnabled: process.argv[1] === "1",
  targetCapabilityEnabled: process.argv[2] === "1",
  maintenanceWorkerEnabled: process.argv[3] === "1"
});
' "$compatibility_enabled" "$target_enabled" "$maintenance_enabled"
}

validate_maintenance_scheduler_owner() {
  local server_enabled="0"
  local worker_enabled="0"
  is_enabled "SERVER_MAINTENANCE_SCHEDULERS_ENABLED" && server_enabled="1"
  is_explicitly_enabled "KNOWLEDGE_MAINTENANCE_SCHEDULER_WORKER_ENABLED" && worker_enabled="1"
  node -e '
const { validateMaintenanceSchedulerOwnershipConfig } = require("./scripts/runtime-unit-worker-config.js");
validateMaintenanceSchedulerOwnershipConfig({
  serverSchedulersEnabled: process.argv[1] === "1",
  maintenanceSchedulerWorkerEnabled: process.argv[2] === "1"
});
' "$server_enabled" "$worker_enabled"
}

validate_batch_ingest_owner() {
  local server_enabled="0"
  local content_queue_enabled="0"
  local content_worker_active="0"
  is_enabled "SERVER_BATCH_INGEST_QUEUE_ENABLED" && server_enabled="1"
  is_explicitly_enabled "CONTENT_BATCH_INGEST_QUEUE_ENABLED" && content_queue_enabled="1"
  if is_explicitly_enabled "CONTENT_WORKER_ENABLED"; then
    content_worker_active="1"
  elif is_enabled "INGEST_WORKER_ENABLED" && [ "$(env_setting "INGEST_WORKER_RUNTIME_UNIT")" = "content-worker" ]; then
    content_worker_active="1"
  fi
  node -e '
const { validateBatchIngestOwnershipConfig } = require("./scripts/runtime-unit-worker-config.js");
validateBatchIngestOwnershipConfig({
  serverQueueEnabled: process.argv[1] === "1",
  contentQueueEnabled: process.argv[2] === "1",
  contentWorkerActive: process.argv[3] === "1"
});
' "$server_enabled" "$content_queue_enabled" "$content_worker_active"
}

validate_runtime_catalog() {
  node -e '
const {
  validateRuntimeContractEnvironment,
  validateRuntimeEntrypoint
} = require("./scripts/runtime-unit-startup-validator.js");
validateRuntimeEntrypoint({ entrypoint: "server.mjs", expectedOwner: "wiki-api" });
validateRuntimeContractEnvironment({
  unitName: process.argv[1],
  contractVersion: process.argv[2],
  capabilityVersion: process.argv[3]
});
' "${ENTERPRISE_WIKI_RUNTIME_UNIT:-}" \
  "${ENTERPRISE_WIKI_RUNTIME_CONTRACT_VERSION:-}" \
  "${ENTERPRISE_WIKI_RUNTIME_CAPABILITY_VERSION:-}"
}

workers_paused() {
  local value
  value="$(env_setting "WORKER_MAINTENANCE_MODE")"
  [ "${value:-0}" = "1" ] \
    || [ -f "$WORKER_MAINTENANCE_LOCK_FILE" ] \
    || [ -f "$DEPLOY_WORKER_MAINTENANCE_LOCK_FILE" ]
}

WIKI_LINT_WORKER_PID=""
FINANCING_RADAR_WORKER_PID=""
FINANCING_REPORT_WORKER_PID=""
US_COMPANY_RADAR_WORKER_PID=""
INGEST_WORKER_PID=""
INDUSTRY_DOCUMENT_WORKER_PID=""
ENTRY_PRESENTATION_WORKER_PID=""
PERSON_DUPLICATE_JUDGE_WORKER_PID=""
KNOWLEDGE_MAINTENANCE_WORKER_PID=""
CONTENT_WORKER_PID=""
KNOWLEDGE_MAINTENANCE_JOB_WORKER_PID=""
REPORT_DELIVERY_WORKER_PID=""
SERVER_PID=""

stop_child() {
  local pid="$1"
  if [ -n "$pid" ] && kill -0 "$pid" >/dev/null 2>&1; then
    kill "$pid" >/dev/null 2>&1 || true
  fi
}

wait_child() {
  local pid="$1"
  if [ -n "$pid" ]; then
    wait "$pid" >/dev/null 2>&1 || true
  fi
}

cleanup() {
  trap - INT TERM EXIT
  stop_child "${WIKI_LINT_WORKER_PID}"
  stop_child "${FINANCING_RADAR_WORKER_PID}"
  stop_child "${FINANCING_REPORT_WORKER_PID}"
  stop_child "${US_COMPANY_RADAR_WORKER_PID}"
  stop_child "${INGEST_WORKER_PID}"
  stop_child "${INDUSTRY_DOCUMENT_WORKER_PID}"
  stop_child "${ENTRY_PRESENTATION_WORKER_PID}"
  stop_child "${PERSON_DUPLICATE_JUDGE_WORKER_PID}"
  stop_child "${KNOWLEDGE_MAINTENANCE_WORKER_PID}"
  stop_child "${CONTENT_WORKER_PID}"
  stop_child "${KNOWLEDGE_MAINTENANCE_JOB_WORKER_PID}"
  stop_child "${REPORT_DELIVERY_WORKER_PID}"
  stop_child "${SERVER_PID}"
  wait_child "${WIKI_LINT_WORKER_PID}"
  wait_child "${FINANCING_RADAR_WORKER_PID}"
  wait_child "${FINANCING_REPORT_WORKER_PID}"
  wait_child "${US_COMPANY_RADAR_WORKER_PID}"
  wait_child "${INGEST_WORKER_PID}"
  wait_child "${INDUSTRY_DOCUMENT_WORKER_PID}"
  wait_child "${ENTRY_PRESENTATION_WORKER_PID}"
  wait_child "${PERSON_DUPLICATE_JUDGE_WORKER_PID}"
  wait_child "${KNOWLEDGE_MAINTENANCE_WORKER_PID}"
  wait_child "${CONTENT_WORKER_PID}"
  wait_child "${KNOWLEDGE_MAINTENANCE_JOB_WORKER_PID}"
  wait_child "${REPORT_DELIVERY_WORKER_PID}"
  wait_child "${SERVER_PID}"
}

validate_runtime_catalog
validate_ingest_worker_owners
validate_report_delivery_owners
validate_report_scheduler_owner
validate_entry_presentation_owner
validate_industry_document_owner
validate_person_duplicate_owner
validate_wiki_lint_owner
validate_maintenance_scheduler_owner
validate_batch_ingest_owner
env PORT="$PORT" node server.mjs &
SERVER_PID="$!"

wait_for_server() {
  local attempts="${SERVER_READY_ATTEMPTS:-30}"
  local delay="${SERVER_READY_DELAY_SECONDS:-1}"
  local url="http://127.0.0.1:${PORT}/api/health"
  for _ in $(seq 1 "$attempts"); do
    if ! kill -0 "$SERVER_PID" >/dev/null 2>&1; then
      echo "server.mjs exited before becoming ready." >&2
      return 1
    fi
    if node -e "fetch(process.argv[1]).then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))" "$url" >/dev/null 2>&1; then
      return 0
    fi
    sleep "$delay"
  done
  echo "server.mjs did not pass health check before worker startup; continuing." >&2
  return 0
}

trap 'cleanup; exit 0' INT TERM
trap cleanup EXIT
wait_for_server

supervise_worker() {
  local label="$1"
  shift
  local child_pid=""
  local restart_delay="${WORKER_RESTART_DELAY_SECONDS:-5}"

  stop_supervised_child() {
    if [ -n "$child_pid" ] && kill -0 "$child_pid" >/dev/null 2>&1; then
      kill "$child_pid" >/dev/null 2>&1 || true
      wait "$child_pid" >/dev/null 2>&1 || true
    fi
  }

  trap 'stop_supervised_child; exit 0' INT TERM
  while kill -0 "$SERVER_PID" >/dev/null 2>&1; do
    echo "Starting ${label}..."
    "$@" &
    child_pid="$!"
    local status=0
    wait "$child_pid" || status="$?"
    child_pid=""
    if ! kill -0 "$SERVER_PID" >/dev/null 2>&1; then
      exit 0
    fi
    echo "${label} exited with status ${status}; restarting in ${restart_delay}s..."
    sleep "$restart_delay"
  done
}

WORKER_START_STAGGER_SECONDS="${WORKER_START_STAGGER_SECONDS:-8}"
if ! [[ "$WORKER_START_STAGGER_SECONDS" =~ ^[0-9]+$ ]]; then
  WORKER_START_STAGGER_SECONDS=8
fi

start_worker() {
  local pid_var="$1"
  local label="$2"
  local delay="$3"
  shift 3
  if [ "${1:-}" = "node" ] && [ -n "${2:-}" ]; then
    node -e '
const { validateRuntimeEntrypoint } = require("./scripts/runtime-unit-startup-validator.js");
validateRuntimeEntrypoint({ entrypoint: process.argv[1] });
' "$2"
  fi
  if [ "$delay" -gt 0 ]; then
    echo "Delaying ${label} startup by ${delay}s..."
  fi
  (
    if [ "$delay" -gt 0 ]; then
      sleep "$delay"
    fi
    supervise_worker "$label" "$@"
  ) &
  printf -v "$pid_var" '%s' "$!"
}

if workers_paused; then
  echo "Worker startup skipped: maintenance mode is enabled."
else
  worker_delay=0

  if is_enabled "INDUSTRY_DOCUMENT_WORKER_ENABLED"; then
    start_worker INDUSTRY_DOCUMENT_WORKER_PID "industry document worker" "$worker_delay" node scripts/industry-document-worker.mjs
    worker_delay=$((worker_delay + WORKER_START_STAGGER_SECONDS))
  fi

  if is_enabled "ENTRY_PRESENTATION_WORKER_ENABLED"; then
    start_worker ENTRY_PRESENTATION_WORKER_PID "entry presentation worker" "$worker_delay" node scripts/entry-presentation-worker.mjs
    worker_delay=$((worker_delay + WORKER_START_STAGGER_SECONDS))
  fi

  if is_enabled "WIKI_LINT_WORKER_ENABLED"; then
    start_worker WIKI_LINT_WORKER_PID "wiki lint worker" "$worker_delay" node scripts/wiki-lint-worker.mjs
    worker_delay=$((worker_delay + WORKER_START_STAGGER_SECONDS))
  fi

  if is_enabled "FINANCING_RADAR_WORKER_ENABLED"; then
    start_worker FINANCING_RADAR_WORKER_PID "financing radar worker" "$worker_delay" node scripts/financing-radar-worker.mjs
    worker_delay=$((worker_delay + WORKER_START_STAGGER_SECONDS))
  fi

  if is_enabled "FINANCING_REPORT_WORKER_ENABLED"; then
    start_worker FINANCING_REPORT_WORKER_PID "financing report worker" "$worker_delay" node scripts/financing-report-worker.mjs
    worker_delay=$((worker_delay + WORKER_START_STAGGER_SECONDS))
  fi

  if is_explicitly_enabled "REPORT_DELIVERY_WORKER_ENABLED"; then
    start_worker REPORT_DELIVERY_WORKER_PID "report delivery worker" "$worker_delay" node scripts/report-delivery-worker.mjs
    worker_delay=$((worker_delay + WORKER_START_STAGGER_SECONDS))
  fi

  if is_enabled "US_COMPANY_RADAR_WORKER_ENABLED"; then
    start_worker US_COMPANY_RADAR_WORKER_PID "US company radar worker" "$worker_delay" node scripts/us-company-radar-worker.mjs
    worker_delay=$((worker_delay + WORKER_START_STAGGER_SECONDS))
  fi

  if is_enabled "INGEST_WORKER_ENABLED"; then
    start_worker INGEST_WORKER_PID "ingest worker" "$worker_delay" node scripts/ingest-worker.mjs
    worker_delay=$((worker_delay + WORKER_START_STAGGER_SECONDS))
  fi

  if is_explicitly_enabled "CONTENT_WORKER_ENABLED"; then
    start_worker CONTENT_WORKER_PID "content worker" "$worker_delay" node scripts/content-worker.mjs
    worker_delay=$((worker_delay + WORKER_START_STAGGER_SECONDS))
  fi

  if is_explicitly_enabled "KNOWLEDGE_MAINTENANCE_JOB_WORKER_ENABLED"; then
    start_worker KNOWLEDGE_MAINTENANCE_JOB_WORKER_PID "knowledge maintenance job worker" "$worker_delay" node scripts/knowledge-maintenance-job-worker.mjs
    worker_delay=$((worker_delay + WORKER_START_STAGGER_SECONDS))
  fi

  if is_enabled "PERSON_DUPLICATE_JUDGE_WORKER_ENABLED"; then
    start_worker PERSON_DUPLICATE_JUDGE_WORKER_PID "person duplicate judge worker" "$worker_delay" node scripts/person/person-duplicate-judge-worker.mjs
    worker_delay=$((worker_delay + WORKER_START_STAGGER_SECONDS))
  fi

  if [ "$(env_setting "ENTRY_PUBLICATION_DURABLE_CONSUMERS_ENABLED")" = "1" ] \
    || is_explicitly_enabled "KNOWLEDGE_MAINTENANCE_SCHEDULER_WORKER_ENABLED" \
    || is_explicitly_enabled "KNOWLEDGE_MAINTENANCE_PERSON_DUPLICATE_ENABLED" \
    || is_explicitly_enabled "KNOWLEDGE_MAINTENANCE_WIKI_LINT_ENABLED"; then
    start_worker KNOWLEDGE_MAINTENANCE_WORKER_PID "knowledge maintenance worker" "$worker_delay" node scripts/knowledge-maintenance-worker.mjs
  fi
fi

wait "${SERVER_PID}"
