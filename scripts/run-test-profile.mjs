#!/usr/bin/env node
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import cliOutput from "../shared/cli-output.js";

const profile = process.argv[2] || "fast";
const allTests = readdirSync("tests")
  .filter((file) => file.endsWith(".test.js"))
  .map((file) => path.join("tests", file))
  .sort();

const slowFilePatterns = [
  /^tests\/api-router\.test\.js$/,
  /^tests\/api-(?:directory|entry|financing-radar|ingest|person|research|search|state|us-company|wiki-lint)-routes\.test\.js$/,
  /^tests\/(?:architecture-boundaries|audit-decorator-architecture|core-entry-architecture|entry-command-architecture|ingest-service-srp-architecture|pipeline-architecture|postgres-template-method-architecture|server-srp-architecture)\.test\.js$/,
  /^tests\/crawler-service-(?:company-search|configured-search|public-page)\.test\.js$/,
  /^tests\/embedding-rag-service\.test\.js$/,
  /^tests\/entry-workflow-(?:actions-.+|approval(?:-.+)?|regeneration-.+)\.test\.js$/,
  /^tests\/feishu-connector-.+\.test\.js$/,
  /^tests\/ingest-(?:analysis-selection|industry-report|materials|materials-quality|persistence)\.test\.js$/,
  /^tests\/model-analysis-service-.+\.test\.js$/,
  /^tests\/us-company-radar(?:-.+)?\.test\.js$/,
  /^tests\/weekly-financing-email-sender\.test\.js$/
];

function isSlowFile(file) {
  return slowFilePatterns.some((pattern) => pattern.test(file));
}

const profiles = {
  full: () => allTests,
  fast: () => allTests.filter((file) => !isSlowFile(file)),
  architecture: () => allTests.filter((file) => /architecture|baseline|public-boundary/.test(file)),
  contract: () => allTests.filter((file) => /(?:api-|routes?|repository|store|postgres|state-access|state-reader|state-adapter|client|route|worker-runtime|readiness|governance)/.test(file)),
  frontend: () => allTests.filter((file) => /tests\/(?:app-|company-directory-|entry-detail-|wiki-directory-|person-frontend-modules\.test\.js)/.test(file)),
  quality: () => allTests.filter((file) => /(?:quality|wiki-lint|wiki-text-normalizer|content-quality|draft-quality|company-intro-schema)/.test(file))
};

if (!profiles[profile]) {
  cliOutput.writeStderr(`Unknown test profile: ${profile}`);
  cliOutput.writeStderr(`Available profiles: ${Object.keys(profiles).join(", ")}`);
  process.exit(2);
}

const files = profiles[profile]();
if (process.argv.includes("--list")) {
  cliOutput.writeStdout(files.join("\n"));
} else {
  if (!files.length) {
    cliOutput.writeStderr(`No tests selected for profile: ${profile}`);
    process.exit(1);
  }

  cliOutput.writeStdout(`Running ${files.length} test files for profile "${profile}"`);
  const result = spawnSync(process.execPath, ["--test", ...files], {
    cwd: process.cwd(),
    env: process.env,
    stdio: "inherit"
  });
  process.exit(result.status || 0);
}
