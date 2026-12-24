#!/usr/bin/env bash
set -euo pipefail

REMOTE_DIR="${REMOTE_DIR:-$(pwd)}"
SERVICE_NAME="${SERVICE_NAME:-enterprise-wiki.service}"
PORT="${PORT:-1234}"

cd "$REMOTE_DIR"

echo "systemd:"
systemctl is-active --quiet "$SERVICE_NAME"
systemctl is-enabled "$SERVICE_NAME" >/dev/null
systemctl --no-pager -l status "$SERVICE_NAME" | sed -n '1,12p'
if [ "${LEGACY_GOVERNANCE_TIMER_REQUIRED:-1}" = "0" ]; then
  echo "Legacy governance observe timer check skipped: LEGACY_GOVERNANCE_TIMER_REQUIRED=0"
else
  timer_name="${LEGACY_GOVERNANCE_OBSERVE_TIMER:-enterprise-wiki-legacy-governance-observe.timer}"
  systemctl is-enabled "$timer_name" >/dev/null
  systemctl is-active --quiet "$timer_name"
  systemctl --no-pager -l status "$timer_name" | sed -n '1,8p'
fi
if [ "${WIKI_JOBS_CLEANUP_TIMER_REQUIRED:-1}" = "0" ]; then
  echo "wiki_jobs cleanup timer check skipped: WIKI_JOBS_CLEANUP_TIMER_REQUIRED=0"
else
  timer_name="${WIKI_JOBS_CLEANUP_TIMER:-enterprise-wiki-wiki-jobs-cleanup.timer}"
  systemctl is-enabled "$timer_name" >/dev/null
  systemctl is-active --quiet "$timer_name"
  systemctl --no-pager -l status "$timer_name" | sed -n '1,8p'
fi
if [ "${BACKUP_RETENTION_TIMER_REQUIRED:-1}" = "0" ]; then
  echo "Backup retention timer check skipped: BACKUP_RETENTION_TIMER_REQUIRED=0"
else
  timer_name="${BACKUP_RETENTION_TIMER:-enterprise-wiki-backup-retention.timer}"
  systemctl is-enabled "$timer_name" >/dev/null
  systemctl is-active --quiet "$timer_name"
  systemctl --no-pager -l status "$timer_name" | sed -n '1,8p'
fi
if [ "${CHROMIUM_SEARCH_SERVICE_REQUIRED:-1}" = "0" ]; then
  echo "Chromium search service check skipped: CHROMIUM_SEARCH_SERVICE_REQUIRED=0"
else
  chromium_search_service="${CHROMIUM_SEARCH_SERVICE:-enterprise-wiki-chromium-search.service}"
  systemctl is-enabled "$chromium_search_service" >/dev/null
  systemctl is-active --quiet "$chromium_search_service"
  chromium_search_url="${CHROMIUM_SEARCH_BASE_URL:-http://127.0.0.1:8090}"
  curl -fsS --max-time 5 "$chromium_search_url/health" | node -e 'let s="";process.stdin.on("data",d=>s+=d);process.stdin.on("end",()=>{const j=JSON.parse(s);if(j.ok!==true||j.service!=="chromium-search")process.exit(1);process.stdout.write(`chromium search health: ${j.ok}\n`)})'
  if [ "${CHROMIUM_SEARCH_REQUIRED_SMOKE:-1}" = "0" ]; then
    echo "Chromium search required-engine smoke skipped: CHROMIUM_SEARCH_REQUIRED_SMOKE=0"
  else
    chromium_search_smoke_query="${CHROMIUM_SEARCH_SMOKE_QUERY:-Anthropic AI company funding}"
    node scripts/chromium-search-engine-smoke.mjs \
      --url "$chromium_search_url" \
      --query "$chromium_search_smoke_query" \
      --gate required \
      --required-engines "${CHROMIUM_SEARCH_REQUIRED_ENGINES:-bing}"
  fi
fi

echo
echo "workers:"
wait_for_process() {
  local label="$1"
  local pattern="$2"
  local timeout_seconds="${3:-90}"
  local elapsed=0
  while [ "$elapsed" -le "$timeout_seconds" ]; do
    if ps -eo pid,args | grep -E "$pattern" | grep -v grep; then
      echo "$label: running"
      return 0
    fi
    sleep 2
    elapsed=$((elapsed + 2))
  done
  echo "$label acceptance failed: process is not running after ${timeout_seconds}s" >&2
  return 1
}

wait_for_runtime_entrypoint() {
  local label="$1"
  local entrypoint="$2"
  local expected_owner="$3"
  local timeout_seconds="${4:-90}"
  local pattern
  pattern="$(node -e '
const { buildRuntimeEntrypointProcessPattern } = require("./scripts/runtime-unit-process-pattern.js");
process.stdout.write(buildRuntimeEntrypointProcessPattern({
  entrypoint: process.argv[1],
  expectedOwner: process.argv[2]
}).pattern);
' "$entrypoint" "$expected_owner")"
  wait_for_process "$label" "$pattern" "$timeout_seconds"
}

runtime_setting() {
  local name="$1"
  local fallback="${2:-}"
  if [ -n "${!name:-}" ]; then
    printf '%s' "${!name}"
    return 0
  fi
  node -e '
const fs = require("fs");
const name = process.argv[1];
const fallback = process.argv[2] || "";
let value = fallback;
try {
  for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
    const index = line.indexOf("=");
    if (index < 0 || line.slice(0, index).trim() !== name) continue;
    value = line.slice(index + 1).trim();
    const quote = value.charAt(0);
    if ((quote === "\"" || quote.charCodeAt(0) === 39) && value.endsWith(quote)) value = value.slice(1, -1);
  }
} catch {}
process.stdout.write(value);
' "$name" "$fallback"
}

content_worker_enabled="$(runtime_setting CONTENT_WORKER_ENABLED 0)"
industry_worker_enabled="$(runtime_setting INDUSTRY_DOCUMENT_WORKER_ENABLED 1)"
content_industry_enabled="$(runtime_setting CONTENT_INDUSTRY_DOCUMENT_ENABLED 0)"
presentation_worker_enabled="$(runtime_setting ENTRY_PRESENTATION_WORKER_ENABLED 1)"
content_presentation_enabled="$(runtime_setting CONTENT_ENTRY_PRESENTATION_ENABLED 0)"

if [ "$content_worker_enabled" = "1" ]; then
  wait_for_runtime_entrypoint \
    "Content worker" \
    "scripts/content-worker.mjs" \
    "content-worker" \
    "${WORKER_ACCEPTANCE_WAIT_SECONDS:-90}"
fi

if [ "${INDUSTRY_DOCUMENT_WORKER_REQUIRED:-1}" = "0" ]; then
  echo "Industry document worker check skipped: INDUSTRY_DOCUMENT_WORKER_REQUIRED=0"
elif [ "$industry_worker_enabled" = "1" ]; then
  wait_for_runtime_entrypoint \
    "Industry document worker" \
    "scripts/industry-document-worker.mjs" \
    "content-worker" \
    "${WORKER_ACCEPTANCE_WAIT_SECONDS:-90}"
elif [ "$content_worker_enabled" = "1" ] && [ "$content_industry_enabled" = "1" ]; then
  echo "Industry document jobs: owned by content worker"
else
  echo "Industry document worker acceptance failed: no active owner configured" >&2
  exit 1
fi

if [ "$presentation_worker_enabled" = "1" ]; then
  wait_for_runtime_entrypoint \
    "Entry presentation worker" \
    "scripts/entry-presentation-worker.mjs" \
    "content-worker" \
    "${WORKER_ACCEPTANCE_WAIT_SECONDS:-90}"
elif [ "$content_worker_enabled" = "1" ] && [ "$content_presentation_enabled" = "1" ]; then
  echo "Entry presentation jobs: owned by content worker"
else
  echo "Entry presentation worker acceptance failed: no active owner configured" >&2
  exit 1
fi

if [ "${US_COMPANY_RADAR_WORKER_REQUIRED:-1}" = "0" ]; then
  echo "US company radar worker check skipped: US_COMPANY_RADAR_WORKER_REQUIRED=0"
else
  wait_for_runtime_entrypoint \
    "US company radar worker" \
    "scripts/us-company-radar-worker.mjs" \
    "radar-overseas-worker" \
    "${WORKER_ACCEPTANCE_WAIT_SECONDS:-90}"
fi

durable_publication_consumers="$(runtime_setting ENTRY_PUBLICATION_DURABLE_CONSUMERS_ENABLED 0)"
maintenance_job_worker_enabled="$(runtime_setting KNOWLEDGE_MAINTENANCE_JOB_WORKER_ENABLED 0)"
maintenance_scheduler_enabled="$(runtime_setting KNOWLEDGE_MAINTENANCE_SCHEDULER_WORKER_ENABLED 0)"
maintenance_person_enabled="$(runtime_setting KNOWLEDGE_MAINTENANCE_PERSON_DUPLICATE_ENABLED 0)"
maintenance_lint_enabled="$(runtime_setting KNOWLEDGE_MAINTENANCE_WIKI_LINT_ENABLED 0)"
if [ "$durable_publication_consumers" = "1" ] \
  || [ "$maintenance_scheduler_enabled" = "1" ] \
  || [ "$maintenance_person_enabled" = "1" ] \
  || [ "$maintenance_lint_enabled" = "1" ]; then
  wait_for_runtime_entrypoint \
    "Knowledge maintenance worker" \
    "scripts/knowledge-maintenance-worker.mjs" \
    "knowledge-maintenance-worker" \
    "${WORKER_ACCEPTANCE_WAIT_SECONDS:-90}"
else
  echo "Knowledge maintenance worker check skipped: no maintenance capability enabled"
fi

if [ "$maintenance_job_worker_enabled" = "1" ]; then
  wait_for_runtime_entrypoint \
    "Knowledge maintenance job worker" \
    "scripts/knowledge-maintenance-job-worker.mjs" \
    "knowledge-maintenance-worker" \
    "${WORKER_ACCEPTANCE_WAIT_SECONDS:-90}"
else
  echo "Knowledge maintenance job worker check skipped: worker not enabled"
fi

if [ -n "${WORKER_ACCEPTANCE_SINCE:-}" ]; then
  node scripts/worker-job-acceptance-check.mjs \
    --since "$WORKER_ACCEPTANCE_SINCE" \
    --publication-queue-max-age-ms "${WORKER_PUBLICATION_QUEUE_MAX_AGE_MS:-300000}" \
    --attempts "${WORKER_JOB_ACCEPTANCE_ATTEMPTS:-19}" \
    --interval-ms "${WORKER_JOB_ACCEPTANCE_INTERVAL_MS:-5000}"
else
  echo "Worker job acceptance skipped: WORKER_ACCEPTANCE_SINCE not set"
fi

echo
echo "http:"
curl -fsSI --max-time 5 "http://127.0.0.1:$PORT/" | sed -n '1,8p'
curl -fsSI --max-time 5 "http://127.0.0.1:$PORT/" | node -e 'let s="";process.stdin.on("data",d=>s+=d);process.stdin.on("end",()=>{if(!/cache-control:\s*.*no-store/i.test(s)){process.stderr.write("cache header check failed for /\n"); process.exit(1)} process.stdout.write("cache header /: no-store\n")})'
node scripts/deployment-api-readiness-check.mjs \
  --base-url "http://127.0.0.1:$PORT" \
  --expected-commit "${DEPLOY_COMMIT:?DEPLOY_COMMIT is required}" \
  --expected-ref "${DEPLOY_REF:?DEPLOY_REF is required}" \
  --runtime-unit wiki-api \
  --attempts 1 \
  --timeout-ms 5000
if [ "${FEISHU_LOOPBACK_SMOKE_REQUIRED:-1}" = "0" ]; then
  echo "Feishu webhook loopback smoke skipped: FEISHU_LOOPBACK_SMOKE_REQUIRED=0"
else
  node scripts/smoke-feishu-webhook-loopback.mjs
fi

echo
echo "state:"
node - <<'NODE'
const fs = require("fs");
const { execFileSync } = require("child_process");
let state = null;
let lastError = null;
for (let attempt = 1; attempt <= 5; attempt += 1) {
  try {
    state = JSON.parse(fs.readFileSync("data/state.json", "utf8"));
    break;
  } catch (error) {
    lastError = error;
    if (attempt < 5) execFileSync("sleep", ["1"]);
  }
}
if (!state) throw lastError;
const count = (value) => Array.isArray(value) ? value.length : 0;
const summary = {
  entries: count(state.entries),
  drafts: count(state.drafts),
  sources: count(state.sources),
  pipeline: count(state.pipeline),
  radarCandidates: count(state.financingRadar && state.financingRadar.candidates),
  users: count(state.users)
};
process.stdout.write(`${JSON.stringify(summary)}\n`);
if (summary.entries < 1) {
  process.stderr.write("state acceptance failed: entries is empty\n");
  process.exit(1);
}
NODE

echo
echo "postgres:"
if systemctl list-unit-files postgresql@16-main.service >/dev/null 2>&1; then
  systemctl is-active --quiet postgresql@16-main.service
  echo "postgresql@16-main.service active"
else
  systemctl is-active --quiet postgresql.service
  echo "postgresql.service active"
fi
node - <<'NODE'
const { loadEnvFile, getRuntimeEnvValue } = require("./shared/runtime-config.js");
const { runPostgresSchemaMigration } = require("./scripts/postgres-schema-migrate.js");
(async () => {
  await loadEnvFile("./.env");
  const databaseUrl = getRuntimeEnvValue("DATABASE_URL");
  if (!databaseUrl) {
    process.stdout.write("DATABASE_URL not set; postgres table check skipped\n");
    return;
  }
  const migration = await runPostgresSchemaMigration({
    databaseUrl,
    verify: true,
    rootDir: process.cwd()
  });
  if (!migration.ok) throw new Error(migration.error);
  process.stdout.write(`${JSON.stringify({
    migrationHead: migration.migration.currentHead,
    registryHead: migration.migration.registryHead,
    pendingMigrations: migration.migration.pendingCount
  })}\n`);
  const { Pool } = require("pg");
  const pool = new Pool({ connectionString: databaseUrl });
  try {
    const tables = ["wiki_entries", "wiki_drafts", "wiki_sources_core", "wiki_pipeline_items", "wiki_app_state"];
    const result = {};
    for (const table of tables) {
      const rows = await pool.query(`select count(*)::int as count from ${table}`);
      result[table] = rows.rows[0].count;
    }
    process.stdout.write(`${JSON.stringify(result)}\n`);
    if (result.wiki_entries < 1) {
      process.stderr.write("postgres acceptance failed: wiki_entries is empty\n");
      process.exitCode = 1;
    }
  } finally {
    await pool.end();
  }
})().catch((error) => {
  process.stderr.write(`${error.stack || error.message || error}\n`);
  process.exit(1);
});
NODE

echo
echo "US BingDirect:"
if [ "${US_COMPANY_BING_ACCEPTANCE_ENABLED:-1}" = "0" ]; then
  echo "US BingDirect acceptance skipped: US_COMPANY_BING_ACCEPTANCE_ENABLED=0"
else
node - <<'NODE'
const { loadEnvFile, getUsCompanyRadarCrawlerConfig, getRuntimeEnvValue } = require("./shared/runtime-config.js");
const { createUsCompanySearchService } = require("./crawler/us-search-service.js");

(async () => {
  await loadEnvFile("./.env");
  const config = getUsCompanyRadarCrawlerConfig();
  const query = getRuntimeEnvValue("US_COMPANY_BING_ACCEPTANCE_QUERY") || "Anthropic funding investors";
  const subject = getRuntimeEnvValue("US_COMPANY_BING_ACCEPTANCE_SUBJECT") || "Anthropic";
  const service = createUsCompanySearchService({
    maxSearchQueries: 1,
    maxCandidatePages: Number(getRuntimeEnvValue("US_COMPANY_BING_ACCEPTANCE_MAX_PAGES") || 4),
    resultLimit: Number(getRuntimeEnvValue("US_COMPANY_BING_ACCEPTANCE_RESULT_LIMIT") || 3),
    appendAuditEvent: async () => {},
    reportCrawlProgress: () => {}
  });
  const search = await service.fetchDirectBingSearchResult(subject, [
    { key: "deployment_acceptance", section: "funding_event", query }
  ], {
    queryLimit: 1,
    maxCandidatePages: Number(getRuntimeEnvValue("US_COMPANY_BING_ACCEPTANCE_MAX_PAGES") || 4),
    searchResultLimit: Number(getRuntimeEnvValue("US_COMPANY_BING_ACCEPTANCE_RESULT_LIMIT") || 3)
  }, config);
  const verifiedPages = search.pages.filter((page) => (
    page?.sourceAcquisitionStatus !== "unverified_domain_hypothesis"
  ));
  const urls = verifiedPages.map((page) => page.url).filter(Boolean);
  const excludedHypotheses = search.pages.length - verifiedPages.length;
  process.stdout.write(`${JSON.stringify({
    provider: config.provider,
    directBingBaseUrl: config.directBingBaseUrl,
    directBingBaseUrls: config.directBingBaseUrls || [],
    query,
    urls: urls.length,
    sample: urls.slice(0, 3),
    excludedHypotheses,
    failures: search.failures.slice(0, 3)
  })}\n`);
  if (!urls.length) {
    process.stderr.write("US BingDirect acceptance failed: no usable Bing results\n");
    process.exit(1);
  }
})().catch((error) => {
  process.stderr.write(`${error.stack || error.message || error}\n`);
  process.exit(1);
});
NODE
fi

echo
echo "pdf font:"
fc-match "Noto Sans CJK SC" || true
node - <<'NODE'
const { createEntryPdfService } = require("./report/entry-pdf-service.js");
const { createEntryPdfBundleReader } = require("./report/entry-pdf-bundle-reader.js");
const { createPostgresWikiStore } = require("./storage/postgres/postgres-wiki-store.js");

(async () => {
const postgresWikiStore = createPostgresWikiStore();
const entryIdResult = await postgresWikiStore.query("SELECT id FROM wiki_entries ORDER BY title, id LIMIT 1");
const entryId = String(entryIdResult?.rows?.[0]?.id || "");
if (!entryId) {
  process.stdout.write("PDF check skipped: no entry\n");
  process.exit(0);
}
const { readEntryPdfBundle } = createEntryPdfBundleReader({ postgresWikiStore });
const service = createEntryPdfService({ readEntryPdfBundle });
const result = await service.renderEntryPdf(entryId);
  if (!result.ok) {
    process.stderr.write(`PDF check failed: ${result.error || "unknown"}\n`);
    process.exit(1);
  }
  process.stdout.write(`PDF ok: ${result.filename}, ${result.buffer.length} bytes\n`);
})().catch((error) => {
  process.stderr.write(`${error.stack || error.message || error}\n`);
  process.exit(1);
});
NODE

echo
echo "recent logs:"
journalctl -u "$SERVICE_NAME" -n 30 --no-pager | tail -30
