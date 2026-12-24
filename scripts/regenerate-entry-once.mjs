import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import cliOutput from "../shared/cli-output.js";

const { writeStdout, writeStderr } = cliOutput;
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const { loadEnvFile, getRuntimeEnvValue } = require("../shared/runtime-config.js");
const { createIngestWorkerRuntimeDeps } = require("./ingest-worker-runtime-deps.js");
const { createRegenerateEntryCommandService } = require("../entry/regenerate-entry-command-service.js");

const entryId = process.argv[2] || "";
if (!entryId) {
  writeStderr("Usage: node scripts/regenerate-entry-once.mjs <entryId>");
  process.exit(2);
}

await loadEnvFile(path.join(rootDir, ".env"));
const dataDir = path.join(rootDir, "data");
const runtime = await createIngestWorkerRuntimeDeps({
  rootDir,
  dataDir,
  stateFile: path.join(dataDir, "state.json"),
  auditFile: path.join(dataDir, "audit-log.jsonl"),
  materialsDir: path.join(dataDir, "materials"),
  readPositiveIntEnv
});

try {
  const command = createRegenerateEntryCommandService({
    entryWorkflowService: runtime.entryWorkflowService,
    readEntrySnapshot: runtime.readState,
    reportProgress(event) {
      writeStdout(`[progress] ${event.stage || ""} ${event.message || ""}`.trim());
      if (event.detail) writeStdout(event.detail);
    }
  });
  writeStdout(JSON.stringify(await command.execute({
    entryId,
    actor: "Codex",
    autoApprove: true
  }), null, 2));
} finally {
  await runtime.postgresWikiStore?.close?.();
}

function readPositiveIntEnv(name, fallback) {
  const parsed = Number(getRuntimeEnvValue(name));
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}
