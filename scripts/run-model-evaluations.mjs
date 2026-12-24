#!/usr/bin/env node

import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createCommandEvaluationSuite } = require("../evaluation/model-evaluation-command-suite.js");
const { createCompanyProfileModelEvaluationSuite } = require("../evaluation/company-profile-model-evaluation-suite.js");
const { renderModelEvaluationReport } = require("../evaluation/model-evaluation-report.js");
const { runModelEvaluationWorkbench } = require("../evaluation/model-evaluation-workbench.js");

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const execFileAsync = promisify(execFile);
const BUILT_IN_SUITES = Object.freeze({
  "content-quality": "scripts/run-quality-evals.mjs",
  "wiki-search": "scripts/evaluate-wiki-search-ranking.mjs",
  "legal-qa": "scripts/evaluate-legal-qa.mjs"
});

const args = parseArgs(process.argv.slice(2));
const selectedSuiteIds = readSuiteIds(args.suite);
if (selectedSuiteIds.includes("company-profile-live")) {
  const { loadEnvFile } = require("../shared/runtime-config.js");
  await loadEnvFile(args["env-file"] ? resolvePath(args["env-file"]) : join(ROOT, ".env"));
}
const suites = selectedSuiteIds.map((suiteId) => suiteId === "company-profile-live"
  ? createLiveCompanyProfileSuite()
  : createOfflineCommandSuite(suiteId));
const baseline = args.baseline ? readJsonFile(resolvePath(args.baseline)) : null;
const report = await runModelEvaluationWorkbench({
  suites,
  repeat: args.repeat,
  baseline,
  thresholds: {
    minPassRate: args["min-pass-rate"],
    maxPassRateDrop: args["max-pass-rate-drop"],
    maxScoreDrop: args["max-score-drop"],
    maxTokenIncreaseRatio: args["max-token-increase-ratio"]
  }
});

if (args.out) writeFileSync(resolvePath(args.out), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(args.json ? `${JSON.stringify(report, null, 2)}\n` : renderModelEvaluationReport(report));
if (!report.ok) process.exitCode = 1;

function createOfflineCommandSuite(suiteId) {
  const relativeScript = BUILT_IN_SUITES[suiteId];
  if (!relativeScript) throw new Error(`Unknown evaluation suite: ${suiteId}`);
  return createCommandEvaluationSuite({
    id: suiteId,
    execute: () => runJsonScript(relativeScript)
  });
}

function createLiveCompanyProfileSuite() {
  const { createModelAnalysisService } = require("../ai/model-analysis-service.js");
  const { createCompanyModelAnalysisCapabilities } = require("../company/public.js");
  const { buildDeepSeekSystemPrompt } = require("../ai/wiki-analysis-prompt.js");
  const { analyzeMaterialLocally, normalizeAnalysisResult, normalizeType } = require("../ingest/ingest-service.js");
  const { INTAKE_RULES, investmentFieldTaxonomy, templates } = require("../shared/shared-config.js");
  const { getModelConfig, getRuntimeEnvValue } = require("../shared/runtime-config.js");
  const { isAbortError, signalWithTimeout } = require("../storage/jobs/job-abort.js");
  const { cleanPublicPageText, isWebsiteBoilerplateLine, stripExternalCitationNumbers } = require("../text/text-cleaning.js");
  const { createWikiTextNormalizer } = require("../text/wiki-text-normalizer.js");
  const config = getModelConfig();
  if (!config.apiKey && !getRuntimeEnvValue("DEEPSEEK_API_KEY") && config.requiresApiKey !== false) {
    throw new Error("company-profile-live requires a configured model API key");
  }
  const normalizer = createWikiTextNormalizer({
    templates,
    intakeRules: INTAKE_RULES,
    companySummarySectionMaxLength: 300,
    cleanPublicPageText,
    isWebsiteBoilerplateLine,
    stripExternalCitationNumbers
  });
  const localDeps = { templates, intakeRules: INTAKE_RULES, investmentFieldTaxonomy, normalizer };
  let auditSink = async () => {};
  const service = createModelAnalysisService({
    readRuntimeEnv: getRuntimeEnvValue,
    createCompanyModelAnalysisCapabilities,
    getModelConfig,
    appendAuditEvent: (type, detail) => auditSink(type, detail),
    buildSystemPrompt: () => buildDeepSeekSystemPrompt({ intakeRules: INTAKE_RULES, investmentFieldTaxonomy }),
    buildModelInput: async (material) => String(material.text || "").slice(0, INTAKE_RULES.maxModelInputLength),
    analyzeLocally: (material) => analyzeMaterialLocally(material, localDeps),
    normalizeResult: (result) => normalizeAnalysisResult(result, localDeps),
    normalizeType: (type) => normalizeType(type, templates),
    isAbortError,
    signalWithTimeout
  });
  const cases = readJsonFile(join(ROOT, "tests/fixtures/model-evaluation/company-profile-live-cases.json"));
  return createCompanyProfileModelEvaluationSuite({
    cases,
    analyzeMaterial: async (material, context) => {
      auditSink = context.recordAuditEvent;
      try {
        return await service.analyzeMaterial(material, { reportProgress: context.reportProgress });
      } finally {
        auditSink = async () => {};
      }
    }
  });
}

async function runJsonScript(relativeScript) {
  let stdout = "";
  try {
    const result = await execFileAsync(process.execPath, [join(ROOT, relativeScript), "--json"], {
      cwd: ROOT,
      maxBuffer: 10 * 1024 * 1024
    });
    stdout = result.stdout;
  } catch (error) {
    stdout = error?.stdout || "";
    if (!String(stdout).trim()) throw error;
  }
  try {
    return JSON.parse(String(stdout));
  } catch (error) {
    throw new Error(`${relativeScript} did not return valid JSON: ${error.message}`);
  }
}

function readSuiteIds(value) {
  const ids = String(value || "content-quality,wiki-search,legal-qa")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (!ids.length) throw new Error("At least one evaluation suite is required");
  for (const id of ids) {
    if (id !== "company-profile-live" && !BUILT_IN_SUITES[id]) throw new Error(`Unknown evaluation suite: ${id}`);
  }
  return Array.from(new Set(ids));
}

function readJsonFile(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function resolvePath(value) {
  return isAbsolute(String(value)) ? String(value) : resolve(ROOT, String(value));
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
