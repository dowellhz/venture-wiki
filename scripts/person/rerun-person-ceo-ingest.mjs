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
const { createPersonCeoIngestService } = require("../../person/ceo/person-ceo-ingest-service.js");
const {
  buildEntryChanges,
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
  throw new Error("CEO 人物重跑的定向 PostgreSQL 能力不可用");
}

try {
  await postgresWikiStore.ensureSchema();
  const state = await postgresWikiStore.readPersonMaintenanceState();
  const baselineEntries = structuredClone(state.entries || []);
  const entriesBefore = Array.isArray(state.entries) ? state.entries : [];
  const peopleBefore = new Map(entriesBefore.filter((entry) => entry.type === "人物").map((entry) => [entry.id, entry]));
  const companies = entriesBefore.filter((entry) => entry.type === "公司" && entry.status === "已发布");
  const service = createPersonCeoIngestService({ now, id });
  const touched = [];

  for (const company of companies) {
    const result = service.upsertCeoPersonsForCompany(state, company);
    for (const person of result.persons || []) {
      touched.push({
        personId: person.id,
        personName: person.title || "",
        companyId: company.id || "",
        companyName: company.title || "",
        created: !peopleBefore.has(person.id)
      });
    }
  }

  const dedupedTouched = dedupeTouched(touched);
  const touchedIds = new Set(dedupedTouched.map(item => item.personId));
  const finalPeople = (state.entries || []).filter(entry => entry?.type === "人物" && touchedIds.has(entry.id));
  const entryChanges = buildEntryChanges(finalPeople, baselineEntries);
  const scheduledEntryChanges = options.execute ? entryChanges.slice(0, options.limit) : entryChanges;
  const summary = {
    dryRun: !options.execute,
    companies: companies.length,
    touchedPersons: dedupedTouched.length,
    changedPersons: entryChanges.length,
    scheduledPersons: scheduledEntryChanges.length,
    remainingPersons: entryChanges.length - scheduledEntryChanges.length,
    createdPersons: dedupedTouched.filter((item) => item.created).length,
    updatedPersons: dedupedTouched.filter((item) => !item.created).length,
    examples: dedupedTouched.slice(0, 20)
  };

  let commit = { ok: true, entries: 0, jobs: 0, batches: 0 };
  let auditWarning = "";
  if (options.execute && scheduledEntryChanges.length) {
    commit = await createPersonMaintenanceCommandService({ repository: postgresWikiStore }).commitChanges({ entryChanges: scheduledEntryChanges });
    const audit = await postgresWikiStore.recordAuditEvent({
      id: `audit_person_ceo_ingest_rerun_${Date.now().toString(36)}`,
      type: "person.ceo_ingest.rerun",
      at: now(),
      detail: { actor: "rerun-person-ceo-ingest", ...summary, committedEntries: commit.entries }
    }).catch(error => ({ ok: false, error: error.message || String(error) }));
    if (audit?.ok === false) auditWarning = audit.error || "audit persistence failed";
  }
  writeStdout(JSON.stringify({
    ok: true,
    expectedCommit: options.expectedCommit,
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

function dedupeTouched(items = []) {
  const seen = new Set();
  const result = [];
  for (const item of items) {
    const key = `${item.personId}:${item.companyId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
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
