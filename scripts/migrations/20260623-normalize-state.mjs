import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import cliOutput from "../../shared/cli-output.js";
const { writeStdout } = cliOutput;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "../..");
const require = createRequire(import.meta.url);

const { loadEnvFile, getRuntimeEnvObject } = require("../../shared/runtime-config.js");
const { stableHash } = require("../../storage/postgres/postgres-wiki-utils.js");
const {
  createPostgresNormalizeStateMigrationStorage
} = require("../../storage/data-access/postgres-runtime-data-access.js");
const { createStateStore, normalizeStateForWrite } = require("../../storage/state/state-store.js");
const { readMaintenanceState } = require("../../storage/state/maintenance-state-access.js");
const { createRadarReadonlyStateWriteGuard } = require("../../storage/local/radar-readonly-state-write-guard.js");

const DATA_DIR = path.join(ROOT_DIR, "data");
const STATE_FILE = path.join(DATA_DIR, "state.json");
const AUDIT_FILE = path.join(DATA_DIR, "audit-log.jsonl");
const ENV_FILE = path.join(ROOT_DIR, ".env");
await loadEnvFile(ENV_FILE);
const DRY_RUN = getRuntimeEnvObject().DRY_RUN === "1" || process.argv.includes("--dry-run");

const stateStore = createStateStore({
  prepareStateWrite: createRadarReadonlyStateWriteGuard({ isPostgresEnabled: () => Boolean(postgresWikiStore?.isEnabled?.()) }),
  dataDir: DATA_DIR,
  stateFile: STATE_FILE,
  auditFile: AUDIT_FILE,
  id
});

const postgresWikiStore = createPostgresNormalizeStateMigrationStorage({
  appendAuditEvent: async (type, detail) => stateStore.appendAuditEvent(type, detail)
});

try {
  await runMigration();
} finally {
  await postgresWikiStore.close();
}

async function runMigration() {
  const result = await readMaintenanceState({ postgresStore: postgresWikiStore,
    readLocalState: () => stateStore.readState(), collection: "entries", dryRun: DRY_RUN });
  if (!result.ok) throw new Error(result.error);
  const { state, source } = result;
  const normalized = normalizeStateForWrite(state);
  const beforeHash = stableHash(state);
  const afterHash = stableHash(normalized);
  const changed = beforeHash !== afterHash;
  const counts = stateCounts(normalized);

  writeStdout(JSON.stringify({
    migration: "20260623-normalize-state",
    source,
    dryRun: DRY_RUN,
    changed,
    counts
  }, null, 2));

  if (!changed || DRY_RUN) return;

  await stateStore.ensureDataDir();
  await stateStore.writeState(normalized);

  await stateStore.appendAuditEvent("migration.normalize_state.completed", {
    actor: "migration:20260623-normalize-state",
    source,
    counts
  });
}

function id(prefix = "id") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function stateCounts(value = {}) {
  return {
    entries: Array.isArray(value.entries) ? value.entries.length : 0,
    drafts: Array.isArray(value.drafts) ? value.drafts.length : 0,
    sources: Array.isArray(value.sources) ? value.sources.length : 0,
    pipeline: Array.isArray(value.pipeline) ? value.pipeline.length : 0,
    radarCandidates: Array.isArray(value.financingRadar?.candidates) ? value.financingRadar.candidates.length : 0
  };
}
