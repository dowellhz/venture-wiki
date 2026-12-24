import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import cliOutput from "../../shared/cli-output.js";
const { writeStdout } = cliOutput;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "../..");
const require = createRequire(import.meta.url);

const { loadEnvFile } = require("../../shared/runtime-config.js");
const { createPostgresRepairBackfillDataAccess } = require("../../storage/data-access/postgres-runtime-data-access.js");
const { create: createPersonFactModel } = require("../../person/model/person-fact-model.js");
const { createPersonQualityBackfillService } = require("../../person/person-quality-backfill-service.js");
const {
  buildEntryChanges,
  buildLowCoverageJobChanges,
  createPersonMaintenanceCommandService
} = require("../../person/services/person-maintenance-command-service.js");
const { verifyDeploymentWriteTarget } = require("../deployment-write-guard.js");

const options = parseOptions(process.argv.slice(2));
await loadEnvFile(path.join(rootDir, ".env"));

if (options.execute) {
  const guard = verifyDeploymentWriteTarget({ rootDir, expectedCommit: options.expectedCommit });
  if (!guard.ok) throw new Error(guard.error);
}

const postgresWikiStore = createPostgresRepairBackfillDataAccess({ appendAuditEvent: async () => {} });
if (!postgresWikiStore.isEnabled()) throw new Error("DATABASE_URL 未配置");
if (!postgresWikiStore.readPersonMaintenanceState || !postgresWikiStore.commitPersonMaintenanceBatch) {
  throw new Error("人物质量回填的定向 PostgreSQL 能力不可用");
}

try {
  await postgresWikiStore.ensureSchema();
  const snapshot = await postgresWikiStore.readPersonMaintenanceState({ includeJobs: true });
  const baselineEntries = structuredClone(snapshot.entries || []);
  const baselineJobs = structuredClone(snapshot.jobs || []);
  const state = {
    entries: snapshot.entries || [],
    companyTaxonomy: snapshot.companyTaxonomy || []
  };
  const personFactModel = createPersonFactModel({ now, id });
  const service = createPersonQualityBackfillService({ personFactModel, now });
  const lowCoverageByPersonId = service.buildLowCoverageByPersonId(snapshot.jobs || []);
  const companyLookup = service.buildCompanyLookup(state.entries);
  const summary = service.backfillPeople(state, { lowCoverageByPersonId, companyLookup });
  const updatedJobs = service.backfillLowCoverageJobs(snapshot.jobs || []);
  const entryChanges = buildEntryChanges(summary.changedEntries || [], baselineEntries);
  const jobChanges = buildLowCoverageJobChanges(updatedJobs.jobs, baselineJobs);
  const scheduledEntryChanges = options.execute ? entryChanges.slice(0, options.limit) : entryChanges;
  const remainingSlots = Math.max(0, options.limit - scheduledEntryChanges.length);
  const scheduledJobChanges = options.execute ? jobChanges.slice(0, remainingSlots) : jobChanges;
  summary.lowCoverageJobs = updatedJobs.changed;
  summary.lowCoverageJobExamples = updatedJobs.examples;

  let commit = { ok: true, entries: 0, jobs: 0, batches: 0 };
  let auditWarning = "";
  if (options.execute && (scheduledEntryChanges.length || scheduledJobChanges.length)) {
    commit = await createPersonMaintenanceCommandService({ repository: postgresWikiStore }).commitChanges({
      entryChanges: scheduledEntryChanges,
      jobChanges: scheduledJobChanges
    });
    const audit = await postgresWikiStore.recordAuditEvent({
      id: `audit_person_quality_backfill_${Date.now().toString(36)}`,
      type: "person.quality_backfill.completed",
      at: now(),
      detail: {
        actor: "person-quality-backfill",
        ...summary,
        committedEntries: commit.entries,
        committedJobs: commit.jobs
      }
    }).catch(error => ({ ok: false, error: error.message || String(error) }));
    if (audit?.ok === false) auditWarning = audit.error || "audit persistence failed";
  }

  writeStdout(JSON.stringify({
    ok: true,
    dryRun: !options.execute,
    expectedCommit: options.expectedCommit,
    plannedEntries: entryChanges.length,
    plannedJobs: jobChanges.length,
    scheduledEntries: scheduledEntryChanges.length,
    scheduledJobs: scheduledJobChanges.length,
    remainingChanges: entryChanges.length + jobChanges.length - scheduledEntryChanges.length - scheduledJobChanges.length,
    commit,
    ...(auditWarning ? { auditWarning } : {}),
    ...summary
  }, null, 2));
} finally {
  await postgresWikiStore.close?.().catch(() => {});
}

function parseOptions(argv = []) {
  const result = { execute: false, expectedCommit: "", limit: 100 };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--execute") result.execute = true;
    else if (arg === "--dry-run") result.execute = false;
    else if (arg === "--expected-commit") result.expectedCommit = String(argv[index += 1] || "").trim();
    else if (arg === "--limit") result.limit = Number(argv[index += 1]);
    else throw new Error(`未知参数：${arg}`);
  }
  if (result.execute && !/^[a-f0-9]{40}$/i.test(result.expectedCommit)) {
    throw new Error("--execute requires an exact --expected-commit");
  }
  if (!Number.isSafeInteger(result.limit) || result.limit < 1 || result.limit > 200) {
    throw new Error("--limit must be an integer from 1 to 200");
  }
  return result;
}

function id(prefix, parts = []) {
  const text = [prefix, ...parts].map((item) => String(item || "").trim()).join(":");
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) hash = ((hash << 5) - hash + text.charCodeAt(index)) | 0;
  return `${prefix}_${Math.abs(hash).toString(36)}`;
}

function now() {
  return new Date().toISOString();
}
