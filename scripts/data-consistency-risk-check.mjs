#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";
import riskManifest from "../shared/data-consistency-risk-manifest.js";

const { writeJson, writeStderr, writeStdout } = cliOutput;
const {
  matchDataConsistencyRiskAreas,
  validateDataConsistencyRiskManifest
} = riskManifest;

export function parseArgs(argv = [], env = process.env) {
  const files = [];
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--file") {
      const next = argv[index + 1];
      if (next && !next.startsWith("--")) {
        files.push(next);
        index += 1;
      }
      continue;
    }
    if (!arg.startsWith("--")) {
      files.push(arg);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) args[key] = "1";
    else {
      args[key] = next;
      index += 1;
    }
  }
  if (env.DATA_CONSISTENCY_RISK_FILES) {
    files.push(...String(env.DATA_CONSISTENCY_RISK_FILES).split(","));
  }
  return {
    files: files.map((item) => String(item || "").trim()).filter(Boolean),
    failOnRisk: args["fail-on-risk"] === "1" || args["fail-on-risk"] === true || env.DATA_CONSISTENCY_RISK_FAIL === "1",
    json: args.json === "1" || args.json === true,
    summaryOnly: args["summary-only"] === "1" || args["summary-only"] === true
  };
}

export function runDataConsistencyRiskCheck(options = {}) {
  const manifestValidation = validateDataConsistencyRiskManifest();
  const matches = matchDataConsistencyRiskAreas(options.files || []);
  const risks = matches.map(({ area, matchedFiles }) => ({
    id: area.id,
    title: area.title,
    description: area.description,
    matchedFiles,
    requiredControls: area.requiredControls,
    requiredTests: area.requiredTests,
    auditCommands: area.auditCommands
  }));
  const requiresReview = risks.length > 0;
  return {
    ok: manifestValidation.ok && !(options.failOnRisk && requiresReview),
    manifestOk: manifestValidation.ok,
    manifestErrors: manifestValidation.errors,
    checkedFiles: (options.files || []).length,
    requiresReview,
    riskCount: risks.length,
    risks
  };
}

function formatText(result = {}) {
  if (!result.manifestOk) return `Data consistency risk manifest is invalid:\n${result.manifestErrors.join("\n")}`;
  if (!result.requiresReview) return "No data consistency high-risk areas matched.";
  const lines = ["Data consistency high-risk areas matched:"];
  for (const risk of result.risks) {
    lines.push(`- ${risk.id}: ${risk.matchedFiles.join(", ")}`);
    lines.push(`  controls: ${risk.requiredControls.join(", ")}`);
    if (risk.auditCommands?.length) lines.push(`  checks: ${risk.auditCommands.join(" && ")}`);
  }
  return lines.join("\n");
}

async function main() {
  const options = parseArgs(process.argv.slice(2), process.env);
  const result = runDataConsistencyRiskCheck(options);
  if (options.json) writeJson(options.summaryOnly ? summarize(result) : result);
  else writeStdout(`${formatText(options.summaryOnly ? summarize(result) : result)}\n`);
  if (!result.ok) process.exitCode = 1;
}

function summarize(result = {}) {
  return {
    ok: result.ok,
    checkedFiles: result.checkedFiles,
    requiresReview: result.requiresReview,
    riskCount: result.riskCount,
    risks: (result.risks || []).map((risk) => ({
      id: risk.id,
      matchedFiles: risk.matchedFiles,
      requiredControls: risk.requiredControls,
      requiredTests: risk.requiredTests
    }))
  };
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
