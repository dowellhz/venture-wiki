#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createLegalQaEvaluationService } = require("../legal-document/legal-qa-evaluation-service.js");

const rootDir = path.resolve(new URL("..", import.meta.url).pathname);
const defaultCasesPath = path.join(rootDir, "tests", "fixtures", "legal-qa-eval-cases.json");
const args = parseArgs(process.argv.slice(2));
const casesPath = args.cases || defaultCasesPath;
const cases = JSON.parse(fs.readFileSync(casesPath, "utf8"));

const service = createLegalQaEvaluationService({
  askLegalQuestion: args.url && args["collection-id"]
    ? (qaCase) => askLegalQuestionOverHttp(qaCase, args)
    : null
});

const summary = await service.run(cases);
if (args["failures-out"]) {
  const failuresPath = path.resolve(rootDir, args["failures-out"]);
  fs.mkdirSync(path.dirname(failuresPath), { recursive: true });
  fs.writeFileSync(failuresPath, `${JSON.stringify(summary.results.filter((result) => !result.passed), null, 2)}\n`);
}
if (args.json) {
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
} else {
  process.stdout.write(renderTextReport(summary));
}
if (!summary.ok) process.exitCode = 1;

async function askLegalQuestionOverHttp(qaCase, options) {
  const baseUrl = String(options.url || "").replace(/\/+$/, "");
  const collectionId = encodeURIComponent(options["collection-id"]);
  const headers = { "content-type": "application/json" };
  if (options.cookie) headers.cookie = options.cookie;
  const response = await fetch(`${baseUrl}/api/legal/collections/${collectionId}/qa`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      question: qaCase.question,
      answerMode: qaCase.answerMode || "file"
    })
  });
  const payload = await response.json();
  if (!response.ok || payload.ok === false) {
    return {
      answer: "",
      citations: [],
      retrievalTrace: {
        status: "api_failed",
        httpStatus: response.status,
        error: payload.error || payload.message || "legal qa api failed"
      }
    };
  }
  return payload.payload || payload;
}

function renderTextReport(summary) {
  const lines = ["Legal QA Eval Report", "====================", ""];
  for (const result of summary.results || []) {
    lines.push(`${result.passed ? "PASS" : "FAIL"} ${result.caseId}`);
    lines.push(`  citations: ${result.metrics.citationCount}, hits: ${result.metrics.hitCount}, status: ${result.metrics.traceStatus || "unknown"}`);
    for (const failure of result.failures || []) lines.push(`  - ${failure.id}: ${failure.reason}`);
  }
  lines.push("");
  lines.push(`Statuses: ${Object.entries(summary.statusCounts || {}).map(([status, count]) => `${status}=${count}`).join(", ") || "none"}`);
  lines.push(`Averages: citations=${summary.averages?.citationCount || 0}, hits=${summary.averages?.hitCount || 0}, candidates=${summary.averages?.candidateChunkCount || 0}`);
  lines.push("", `Summary: ${summary.passedCount}/${summary.totalCount} cases passed`);
  return `${lines.join("\n")}\n`;
}

function parseArgs(argv) {
  const parsed = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) parsed[key] = true;
    else {
      parsed[key] = next;
      index += 1;
    }
  }
  return parsed;
}
