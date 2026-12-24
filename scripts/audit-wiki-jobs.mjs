import runtimeConfig from "../shared/runtime-config.js";
import cliOutput from "../shared/cli-output.js";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const { loadEnvFile } = runtimeConfig;
const { writeStdout } = cliOutput;
const require = createRequire(import.meta.url);
const { createPostgresAuditRuntimeStorage } = require("../storage/data-access/postgres-runtime-data-access.js");

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
await loadEnvFile(path.join(repoRoot, ".env")).catch(() => {});

const limit = readNumberArg("--limit", 10, 1, 100);
const terminalDays = readNumberArg("--terminal-days", 14, 1, 365);
const { dataAccess: store } = createPostgresAuditRuntimeStorage({ appendAuditEvent: async () => {} });

if (!store.isEnabled()) {
  writeStdout(JSON.stringify({
    ok: true,
    postgres: { enabled: false },
    message: "DATABASE_URL 未配置，wiki_jobs Postgres 审计已跳过。"
  }, null, 2));
  process.exit(0);
}

try {
  await store.ensureSchema();
  const [overview, byTypeStatus, largestJobs, terminalPruneCandidates] = await Promise.all([
    readOverview(),
    readByTypeStatus(),
    readLargestJobs(),
    readTerminalPruneCandidates()
  ]);

  writeStdout(JSON.stringify({
    ok: true,
    generatedAt: new Date().toISOString(),
    limit,
    terminalDays,
    overview,
    byTypeStatus,
    largestJobs,
    terminalPruneCandidates
  }, null, 2));
} finally {
  await store.close?.().catch(() => {});
}

async function readOverview() {
  const result = await store.query(`
    SELECT
      COUNT(*)::int AS total_jobs,
      COALESCE(SUM(pg_column_size(data)), 0)::bigint AS data_bytes,
      COALESCE(AVG(pg_column_size(data)), 0)::bigint AS avg_data_bytes,
      COALESCE(MAX(pg_column_size(data)), 0)::int AS max_data_bytes,
      COALESCE(SUM(pg_column_size(result)), 0)::bigint AS result_bytes,
      COUNT(*) FILTER (WHERE status IN ('queued', 'running'))::int AS active_jobs,
      COUNT(*) FILTER (WHERE status IN ('completed', 'failed', 'cancelled'))::int AS terminal_jobs
    FROM wiki_jobs
  `);
  return result.rows?.[0] || {};
}

async function readByTypeStatus() {
  const result = await store.query(`
    SELECT
      job_type,
      status,
      COUNT(*)::int AS jobs,
      COALESCE(SUM(pg_column_size(data)), 0)::bigint AS data_bytes,
      COALESCE(MAX(pg_column_size(data)), 0)::int AS max_data_bytes,
      MAX(updated_at) AS last_updated_at
    FROM wiki_jobs
    GROUP BY job_type, status
    ORDER BY data_bytes DESC, jobs DESC
    LIMIT $1
  `, [limit]);
  return result.rows || [];
}

async function readLargestJobs() {
  const result = await store.query(`
    SELECT
      id,
      job_type,
      status,
      pg_column_size(data)::int AS data_bytes,
      pg_column_size(result)::int AS result_bytes,
      updated_at,
      completed_at
    FROM wiki_jobs
    ORDER BY pg_column_size(data) DESC
    LIMIT $1
  `, [limit]);
  return result.rows || [];
}

async function readTerminalPruneCandidates() {
  const result = await store.query(`
    SELECT
      COUNT(*)::int AS jobs,
      COALESCE(SUM(pg_column_size(data)), 0)::bigint AS data_bytes,
      COALESCE(MAX(pg_column_size(data)), 0)::int AS max_data_bytes
    FROM wiki_jobs
    WHERE status IN ('completed', 'failed', 'cancelled')
      AND COALESCE(completed_at, updated_at) < now() - ($1::int * interval '1 day')
  `, [terminalDays]);
  return result.rows?.[0] || {};
}

function readNumberArg(name, fallback, min, max) {
  const index = process.argv.indexOf(name);
  const value = index >= 0 ? Number(process.argv[index + 1]) : fallback;
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}
