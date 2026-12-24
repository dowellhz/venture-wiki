import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import cliOutput from "../../shared/cli-output.js";
const { writeStdout, writeStderr } = cliOutput;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "../..");
const require = createRequire(import.meta.url);

const { loadEnvFile, getModelConfig, getRuntimeEnvValue } = require("../../shared/runtime-config.js");
const {
  createPostgresPersonDuplicateMaintenanceDataAccess
} = require("../../storage/data-access/postgres-runtime-data-access.js");
const { createPersonDuplicateAiJudgeService } = require("../../person/services/person-duplicate-ai-judge-service.js");
const { createPersonDuplicateJudgePipelineService } = require("../../person/services/person-duplicate-judge-pipeline-service.js");
const {
  readPersonDuplicateReviewState
} = require("../../person/services/person-duplicate-review-repository-adapter.js");
const { buildDuplicatePersonPairs, summarizeOutputPerson } = require("../../person/services/person-duplicate-candidate-service.js");

await loadEnvFile(path.join(rootDir, ".env"));

const args = parseArgs(process.argv.slice(2));
const name = String(args.name || args._[0] || "").trim();
const leftId = String(args.leftId || "").trim();
const rightId = String(args.rightId || "").trim();
const minSameNameCount = Math.max(2, Number(args.minSameNameCount || 2));

if (!name && !(leftId && rightId)) {
  writeStderr("Usage: node scripts/person/judge-person-duplicates.mjs --name 都大龙");
  writeStderr("   or: node scripts/person/judge-person-duplicates.mjs --left-id person_a --right-id person_b");
  process.exit(1);
}

const personDataAccess = createPostgresPersonDuplicateMaintenanceDataAccess({ appendAuditEvent: async () => {} });
const appendAuditEvent = async (event, detail = {}) => {
  await personDataAccess.recordAuditEvent?.({
    at: new Date().toISOString(),
    event,
    ...detail
  }).catch(() => {});
};
const judgeService = createPersonDuplicateAiJudgeService({
  getModelConfig,
  appendAuditEvent,
  timeoutMs: positiveInt(getRuntimeEnvValue("DEEPSEEK_PERSON_CLEAN_TIMEOUT_MS"), 30000)
});
const durableJudgeService = createPersonDuplicateJudgePipelineService({
  checkpointStore: personDataAccess,
  judgeService,
  getModelConfig
});

try {
  const people = await personDataAccess.readEntriesByType("人物");
  const previousWorkerState = await readPersonDuplicateReviewState({
    store: personDataAccess,
    allowLegacyFallback: false
  });
  const historicalPairKeys = new Set((previousWorkerState.results || [])
    .map((item) => item?.pairKey || [item?.left?.id, item?.right?.id].filter(Boolean).sort().join("::")).filter(Boolean));
  const pairs = buildDuplicatePersonPairs(people, { name, leftId, rightId, minSameNameCount });
  const results = [];
  for (const pair of pairs) {
    const pairKey = [pair.left?.id, pair.right?.id].filter(Boolean).sort().join("::");
    const decision = await durableJudgeService.judgeDuplicatePair(pair, {
      actor: "person-duplicate-judge-cli",
      historicalUsageUnknown: Boolean(previousWorkerState.lastRunAt) || historicalPairKeys.has(pairKey)
    });
    results.push({
      left: summarizeOutputPerson(pair.left),
      right: summarizeOutputPerson(pair.right),
      decision
    });
  }
  writeStdout(JSON.stringify({
    ok: true,
    candidatePairs: pairs.length,
    results
  }, null, 2));
} finally {
  await personDataAccess.close?.().catch(() => {});
}

function parseArgs(argv = []) {
  const result = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) {
      result._.push(arg);
      continue;
    }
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

function positiveInt(value, fallback) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}
