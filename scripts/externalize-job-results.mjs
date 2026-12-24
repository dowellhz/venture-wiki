import runtimeConfig from "../shared/runtime-config.js";
import cliOutput from "../shared/cli-output.js";
const { writeStdout } = cliOutput;

const { getRuntimeEnvValue } = runtimeConfig;
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { readMaintenanceState } = require("../storage/state/maintenance-state-access.js");
const { createStateStore } = require("../storage/state/state-store.js");
const { createRadarReadonlyStateWriteGuard } = require("../storage/local/radar-readonly-state-write-guard.js");
const { createJobResultStore } = require("../storage/jobs/job-result-store.js");
const {
  createPostgresJobResultExternalizationMigrationStorage
} = require("../storage/data-access/postgres-runtime-data-access.js");

const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dataDir = getRuntimeEnvValue("WIKI_DATA_DIR") || path.join(rootDir, "data");
const stateFile = getRuntimeEnvValue("WIKI_STATE_FILE") || path.join(dataDir, "state.json");
const inlineMaxBytes = Number(getRuntimeEnvValue("JOB_RESULT_INLINE_MAX_BYTES") || 20 * 1024);
const dryRun = process.argv.includes("--dry-run");

const postgresMigrationStore = getRuntimeEnvValue("DATABASE_URL")
  ? createPostgresJobResultExternalizationMigrationStorage({
      databaseUrl: getRuntimeEnvValue("DATABASE_URL")
    })
  : null;
try {
const selection = await readMaintenanceState({ postgresStore: postgresMigrationStore, dryRun, collection: "jobs",
  readLocalState: async () => JSON.parse(await readFile(stateFile, "utf8")) });
if (!selection.ok) throw Object.assign(new Error(selection.error), { code: selection.code });
const { state } = selection;
const stateStore = createStateStore({
  dataDir, stateFile,
  prepareStateWrite: createRadarReadonlyStateWriteGuard({
    isPostgresEnabled: () => Boolean(postgresMigrationStore?.isEnabled?.())
  })
});
const jobs = Array.isArray(state.jobs) ? state.jobs : [];
const jobResultStore = createJobResultStore({ dataDir });

let changed = 0;
let bytesMoved = 0;
for (const job of jobs) {
  if (!job?.id || !job.result || typeof job.result !== "object" || job.result.resultRef) continue;
  const content = JSON.stringify(job.result);
  const bytes = Buffer.byteLength(content);
  if (bytes <= inlineMaxBytes) continue;
  bytesMoved += bytes;
  changed += 1;
  if (dryRun) continue;
  const storage = await jobResultStore.writeResult(job.id, job.result);
  job.result = summarizeStoredJobResult(job.result, storage);
}

if (!dryRun && changed) {
  await stateStore.writeState(state);
}

writeStdout(JSON.stringify({
  ok: true,
  dryRun,
  changed,
  bytesMoved,
  stateFile,
  stateSource: selection.source,
  inlineMaxBytes
}, null, 2));
} finally {
  await postgresMigrationStore?.close?.().catch(() => {});
}

function summarizeStoredJobResult(result, storage) {
  return {
    ok: Boolean(result.ok),
    error: sanitizeJobError(result.error || ""),
    entryId: result.entryId || "",
    entryTitle: result.entryTitle || result.companyName || "",
    companyName: result.companyName || result.entryTitle || "",
    draftId: result.draftId || "",
    addedDrafts: Number(result.addedDrafts || 0),
    updatedExisting: Boolean(result.updatedExisting),
    autoApproved: Boolean(result.autoApproved),
    resultRef: storage.resultRef,
    resultBytes: storage.resultBytes
  };
}

function sanitizeJobError(value) {
  return String(value || "").replace(/\s+/g, " ").slice(0, 500);
}
