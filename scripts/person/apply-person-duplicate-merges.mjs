import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import cliOutput from "../../shared/cli-output.js";
const { writeStdout } = cliOutput;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "../..");
const require = createRequire(import.meta.url);

const { loadEnvFile } = require("../../shared/runtime-config.js");
const {
  createPostgresPersonDuplicateMaintenanceDataAccess
} = require("../../storage/data-access/postgres-runtime-data-access.js");
const { createPersonDuplicateMergeService } = require("../../person/services/person-duplicate-merge-service.js");
const { readPersonDuplicateReviewState } = require("../../person/services/person-duplicate-review-repository-adapter.js");

await loadEnvFile(path.join(rootDir, ".env"));

const args = parseArgs(process.argv.slice(2));
const apply = Boolean(args.apply);
const dryRun = !apply;
const minConfidence = Number.isFinite(Number(args.minConfidence)) ? Number(args.minConfidence) : 0.85;
const survivorId = String(args.survivorId || "").trim();
const duplicateId = String(args.duplicateId || "").trim();
const maxMerges = Math.max(1, Number(args.maxMerges || 20));

const personDataAccess = createPostgresPersonDuplicateMaintenanceDataAccess({ appendAuditEvent: async () => {} });
const appendAuditEvent = async (event, detail = {}) => {
  await personDataAccess.recordAuditEvent?.({
    at: new Date().toISOString(),
    event,
    ...detail
  }).catch(() => {});
};
const mergeService = createPersonDuplicateMergeService({
  postgresWikiStore: personDataAccess,
  appendAuditEvent
});

try {
  const mergeRequests = survivorId && duplicateId
    ? [{ survivorId, duplicateId, decision: { samePerson: true, confidence: 1, recommendedAction: "merge", survivorId, reason: "manual explicit pair" } }]
    : await readRecommendedMergeRequests();
  const selected = mergeRequests.slice(0, maxMerges);
  const results = [];
  for (const item of selected) {
    const result = await mergeService.mergeDuplicatePair({
      survivorId: item.survivorId,
      duplicateId: item.duplicateId,
      decision: item.decision,
      actor: "apply-person-duplicate-merges",
      dryRun
    });
    results.push(result);
  }
  writeStdout(JSON.stringify({
    ok: results.every((item) => item.ok),
    dryRun,
    requested: mergeRequests.length,
    processed: results.length,
    results
  }, null, 2));
} finally {
  await personDataAccess.close?.().catch(() => {});
}

async function readRecommendedMergeRequests() {
  const workerState = await readPersonDuplicateReviewState({ store: personDataAccess });
  const results = Array.isArray(workerState?.results) ? workerState.results : [];
  return results
    .filter((item) => item?.decision?.samePerson === true)
    .filter((item) => item?.decision?.recommendedAction === "merge")
    .filter((item) => Number(item?.decision?.confidence || 0) >= minConfidence)
    .map((item) => {
      const survivorId = String(item.decision?.survivorId || item.left?.id || "").trim();
      const duplicateId = survivorId === item.left?.id ? item.right?.id : item.left?.id;
      return {
        survivorId,
        duplicateId,
        decision: item.decision
      };
    })
    .filter((item) => item.survivorId && item.duplicateId && item.survivorId !== item.duplicateId);
}

function parseArgs(argv = []) {
  const result = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) {
      result[key] = true;
      continue;
    }
    result[key] = next;
    index += 1;
  }
  return result;
}
