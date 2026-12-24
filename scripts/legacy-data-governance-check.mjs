#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import { runLegacyDataAudit } from "./audit-legacy-data.mjs";
import { runLegacyDataBackfill } from "./backfill-legacy-data.mjs";
import {
  evaluateLegacyGovernance,
  normalizeGovernanceOptions,
  parseArgs,
  readObservationEvaluation
} from "./legacy-data-governance-check-helpers.mjs";

const { writeJson, writeStderr } = cliOutput;
const DEFAULT_DOMAIN = "all";
export { buildExitReadiness, evaluateDomainExitReadiness, evaluateLegacyGovernance, parseArgs } from "./legacy-data-governance-check-helpers.mjs";

export async function runLegacyDataGovernanceCheck(options = {}) {
  const normalized = normalizeGovernanceOptions({ domain: DEFAULT_DOMAIN, ...options });
  const auditRunner = options.auditRunner || runLegacyDataAudit;
  const backfillRunner = options.backfillRunner || runLegacyDataBackfill;
  const audit = await auditRunner({
    domain: normalized.domain,
    limit: normalized.limit,
    failOn: normalized.failOn,
    summaryOnly: true
  });
  const dryRun = await backfillRunner({
    domain: normalized.domain,
    limit: normalized.limit,
    apply: false,
    failOn: normalized.failOn,
    summaryOnly: true
  });
  if (normalized.exitReadiness && !normalized.observation && normalized.observationFile) {
    normalized.observation = await readObservationEvaluation({
      file: normalized.observationFile,
      windowDays: normalized.observationWindowDays,
      minCount: normalized.observationMinCount,
      now: normalized.observationNow,
      readText: options.readText
    });
  }
  return evaluateLegacyGovernance({ audit, dryRun, options: normalized });
}

async function main() {
  const options = parseArgs(process.argv.slice(2), process.env);
  const result = await runLegacyDataGovernanceCheck(options);
  writeJson(result);
  if (!result.ok) process.exitCode = 1;
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
