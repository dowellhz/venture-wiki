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
const { createSourceContentStore } = require("../storage/source/source-content-store.js");
const {
  createPostgresSourceContentExternalizationMigrationStorage
} = require("../storage/data-access/postgres-runtime-data-access.js");

const rootDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dataDir = getRuntimeEnvValue("WIKI_DATA_DIR") || path.join(rootDir, "data");
const stateFile = getRuntimeEnvValue("WIKI_STATE_FILE") || path.join(dataDir, "state.json");
const auditFile = getRuntimeEnvValue("WIKI_AUDIT_FILE") || path.join(dataDir, "audit-log.jsonl");
const inlineMaxChars = Number(getRuntimeEnvValue("SOURCE_CONTENT_INLINE_MAX_CHARS") || 2000);
const dryRun = process.argv.includes("--dry-run");

const postgresMigrationStore = getRuntimeEnvValue("DATABASE_URL")
  ? createPostgresSourceContentExternalizationMigrationStorage({
      databaseUrl: getRuntimeEnvValue("DATABASE_URL")
    })
  : null;
try {
const selection = await readMaintenanceState({ postgresStore: postgresMigrationStore, dryRun, collection: "sources",
  readLocalState: async () => JSON.parse(await readFile(stateFile, "utf8")) });
if (!selection.ok) throw Object.assign(new Error(selection.error), { code: selection.code });
const { state } = selection;
const before = countSourceContentRefs(state);

const stateStore = createStateStore({
  prepareStateWrite: createRadarReadonlyStateWriteGuard({ isPostgresEnabled: () => Boolean(postgresMigrationStore?.isEnabled?.()) }),
  dataDir,
  stateFile,
  auditFile,
  id: (prefix) => `${prefix}_${Date.now()}`,
  sourceContentStore: dryRun ? createDryRunSourceContentStore() : createSourceContentStore({ dataDir }),
  sourceContentInlineMaxChars: inlineMaxChars
});
const externalized = await stateStore.externalizeState(state);
const after = countSourceContentRefs(externalized);
const changed = after.refs - before.refs;

if (!dryRun && changed > 0) {
  await stateStore.writeState(externalized);
}

writeStdout(JSON.stringify({
  ok: true,
  dryRun,
  changed,
  before,
  after,
  stateFile,
  stateSource: selection.source,
  inlineMaxChars
}, null, 2));
} finally {
  await postgresMigrationStore?.close?.().catch(() => {});
}

function countSourceContentRefs(state = {}) {
  let refs = 0;
  let inlineChars = 0;
  let externalBytes = 0;
  for (const source of Array.isArray(state.sources) ? state.sources : []) {
    for (const field of ["parsedText", "extractedMarkdown"]) {
      inlineChars += String(source?.[field] || "").length;
      if (source?.[`${field}Ref`]) refs += 1;
      externalBytes += Number(source?.[`${field}Bytes`] || 0);
    }
    for (const page of Array.isArray(source?.publicPages) ? source.publicPages : []) {
      for (const field of ["rawText", "rawMarkdown"]) {
        inlineChars += String(page?.[field] || "").length;
        if (page?.[`${field}Ref`]) refs += 1;
        externalBytes += Number(page?.[`${field}Bytes`] || 0);
      }
    }
  }
  return { refs, inlineChars, externalBytes };
}

function createDryRunSourceContentStore() {
  return {
    async writeContent(sourceId, relativePath, content) {
      return {
        ref: `objects/sources/${String(sourceId || "unknown-source")}/${relativePath}`,
        bytes: Buffer.byteLength(String(content || ""))
      };
    }
  };
}
