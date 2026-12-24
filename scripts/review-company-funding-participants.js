#!/usr/bin/env node
"use strict";

const path = require("node:path");
const fs = require("node:fs");
const { writeStdout, writeStderr } = require("../shared/cli-output.js");
const {
  getModelConfig,
  loadEnvFile
} = require("../shared/runtime-config.js");
const {
  createPostgresFundingRepairRuntimeStorage
} = require("../storage/data-access/postgres-runtime-data-access.js");
const {
  createFundingParticipantReviewAiService
} = require("../shared-company/funding/funding-participant-review-ai-service.js");
const {
  createCompanyFundingParticipantRepairService
} = require("../company/company-funding-participant-repair-service.js");
const {
  isAbortError,
  signalWithTimeout
} = require("../storage/jobs/job-abort.js");
const {
  verifyDeploymentWriteTarget
} = require("./deployment-write-guard.js");

const ROOT_DIR = path.resolve(__dirname, "..");
const MAX_EXECUTE_TARGETS = 20;
const MAX_STORED_EVIDENCE_PAGES = 20;

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.execute || options.planFile) {
    const guard = verifyDeploymentWriteTarget({
      rootDir: ROOT_DIR,
      expectedCommit: options.expectedCommit
    });
    if (!guard.ok) throw new Error(guard.error);
  }
  await loadEnvFile(path.join(ROOT_DIR, ".env"));
  const { dataAccess: store } = createPostgresFundingRepairRuntimeStorage({});
  if (!store.isEnabled()) throw new Error("DATABASE_URL is not configured");
  const suppliedPlan = options.execute && options.planFile
    ? readReviewPlanFile(options.planFile)
    : null;
  const appendAuditEvent = async (type, detail) => store.recordAuditEvent?.({
    id: `audit_company_funding_participant_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    type,
    at: new Date().toISOString(),
    detail
  });
  try {
    await store.ensureSchema();
    const reviewService = createFundingParticipantReviewAiService({
      getModelConfig,
      appendAuditEvent,
      signalWithTimeout,
      isAbortError
    });
    const repairService = createCompanyFundingParticipantRepairService({
      readEntry: (entryId) => store.readEntryById(entryId),
      readEvidencePages: (entry, events) => readStoredEvidencePages(store, entry, events),
      reviewCompanyFunding: reviewService.reviewCompanyFunding,
      commitRepair: (payload) => store.commitCompanyFundingParticipantRepair(payload),
      appendAuditEvent
    });
    const companies = selectTargets(await store.readEntriesByType("公司"), options);
    const results = [];
    for (const company of companies) {
      const result = await repairService.repairEntry({
        entryId: company.id,
        execute: options.execute,
        actor: "scripts/review-company-funding-participants",
        reviewPlan: suppliedPlan,
        deploymentCommit: options.expectedCommit
      });
      results.push(summarizeResult(company, result));
      if (!options.execute && options.planFile && result.reviewPlan) {
        writeReviewPlanFile(options.planFile, result.reviewPlan);
      }
    }
    writeStdout(JSON.stringify({
      ok: results.every((result) => result.ok),
      mode: options.execute ? "execute" : "dry-run",
      total: results.length,
      written: results.filter((result) => result.written).length,
      failed: results.filter((result) => !result.ok).length,
      results
    }, null, 2));
  } finally {
    await store.close?.().catch(() => {});
  }
}

function parseArgs(argv = []) {
  const options = {
    execute: false,
    all: false,
    ids: [],
    names: [],
    limit: 50,
    expectedCommit: "",
    planFile: ""
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--execute") options.execute = true;
    else if (arg === "--dry-run") options.execute = false;
    else if (arg === "--all") options.all = true;
    else if (arg === "--id") options.ids.push(String(argv[++index] || "").trim());
    else if (arg === "--name") options.names.push(String(argv[++index] || "").trim());
    else if (arg === "--limit") options.limit = Math.max(1, Number.parseInt(argv[++index], 10) || 0);
    else if (arg === "--expected-commit") options.expectedCommit = String(argv[++index] || "").trim();
    else if (arg === "--plan-file") options.planFile = String(argv[++index] || "").trim();
    else if (arg === "--help" || arg === "-h") options.help = true;
  }
  if (options.help) {
    writeStdout("Usage: node scripts/review-company-funding-participants.js [--dry-run] [--execute --id ID|--name NAME --expected-commit SHA] [--plan-file PATH] [--all --limit N]");
    process.exit(0);
  }
  if (!options.all && !options.ids.length && !options.names.length) {
    throw new Error("Choose --all, --id, or --name");
  }
  if (options.execute && !options.ids.length && !options.names.length) {
    throw new Error("--execute requires explicit --id or --name targets");
  }
  if (options.execute && options.limit > MAX_EXECUTE_TARGETS) {
    throw new Error(`--execute supports at most ${MAX_EXECUTE_TARGETS} targets per run`);
  }
  if (options.planFile && (options.all || options.ids.length + options.names.length !== 1)) {
    throw new Error("--plan-file requires exactly one explicit --id or --name target");
  }
  if (options.planFile && !/^[a-f0-9]{40}$/i.test(options.expectedCommit)) {
    throw new Error("--plan-file requires an exact --expected-commit");
  }
  return options;
}

function selectTargets(companies = [], options = {}) {
  const ids = new Set(options.ids.map(normalizeLookup));
  const names = new Set(options.names.map(normalizeLookup));
  return (companies || [])
    .filter((company) => options.all || ids.has(normalizeLookup(company.id)) || names.has(normalizeLookup(company.title)))
    .slice(0, options.limit);
}

async function readStoredEvidencePages(store, entry = {}, events = []) {
  const sources = await store.readSourcesByIds(entry.sourceIds || []);
  const eventUrls = new Set((events || []).flatMap((event) => [
    event.sourceUrl,
    ...(event.sourceRefs || []).map((ref) => ref?.url)
  ]).map(normalizeUrl).filter(Boolean));
  const pages = dedupeEvidencePages((sources || []).flatMap(sourceEvidencePages));
  return pages
    .map((page, index) => ({
      page,
      index,
      eventLinked: eventUrls.has(normalizeUrl(page.url))
    }))
    .sort((left, right) => Number(right.eventLinked) - Number(left.eventLinked) || left.index - right.index)
    .slice(0, MAX_STORED_EVIDENCE_PAGES)
    .map((item) => item.page);
}

function sourceEvidencePages(source = {}) {
  const nestedPages = [
    ...(Array.isArray(source.publicPages) ? source.publicPages : []),
    ...(Array.isArray(source.data?.publicPages) ? source.data.publicPages : [])
  ].flatMap((page) => buildEvidencePage(page, source.title || source.sourceTitle || ""));
  const direct = buildEvidencePage({
    ...source,
    url: source.url || source.sourceUrl || source.sourcePath || source.originalPath || ""
  }, source.title || source.sourceTitle || "");
  return [...nestedPages, ...direct];
}

function buildEvidencePage(value = {}, fallbackTitle = "") {
  const url = String(value.url || value.sourceUrl || value.sourcePath || "").trim();
  const normalizedUrl = normalizeUrl(url);
  const text = [
    value.publishedAt,
    value.rawMarkdown,
    value.rawText,
    value.parsedText,
    value.text,
    value.content,
    value.data?.rawMarkdown,
    value.data?.rawText,
    value.data?.parsedText,
    value.data?.text
  ].map((item) => String(item || "").trim()).filter(Boolean).join("\n\n");
  if (!normalizedUrl || text.length < 20) return [];
  return [{
    url,
    title: value.title || value.sourceTitle || fallbackTitle || "",
    text
  }];
}

function dedupeEvidencePages(pages = []) {
  const byUrl = new Map();
  for (const page of pages) {
    const key = normalizeUrl(page.url);
    if (!key) continue;
    const existing = byUrl.get(key);
    if (!existing || page.text.length > existing.text.length) byUrl.set(key, page);
  }
  return Array.from(byUrl.values());
}

function summarizeResult(company, result = {}) {
  return {
    id: company.id,
    title: company.title || "",
    ok: result.ok === true,
    status: result.status || "",
    written: Boolean(result.written),
    error: result.error || "",
    findings: (result.findings || []).map((finding) => finding.code),
    beforeRevision: result.beforeRevision || "",
    afterRevision: result.afterRevision || "",
    beforeEvents: result.beforeEvents || 0,
    afterEvents: result.afterEvents || 0,
    reviewDecisions: countReviewDecisions(result.reviews || []),
    reviewPlanRevision: result.reviewPlan?.planRevision || ""
  };
}

function readReviewPlanFile(filePath) {
  const plan = JSON.parse(fs.readFileSync(path.resolve(filePath), "utf8"));
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) {
    throw new Error("融资参与方复核计划文件格式无效");
  }
  return plan;
}

function writeReviewPlanFile(filePath, plan) {
  const target = path.resolve(filePath);
  const temporary = `${target}.tmp-${process.pid}`;
  fs.writeFileSync(temporary, `${JSON.stringify(plan, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temporary, target);
}

function countReviewDecisions(reviews = []) {
  const counts = { accept: 0, repair: 0, reject: 0, unresolved: 0 };
  for (const review of reviews) {
    const decision = String(review?.decision || "unresolved");
    counts[decision] = (counts[decision] || 0) + 1;
  }
  return counts;
}

function normalizeLookup(value = "") {
  return String(value || "").trim().toLowerCase();
}

function normalizeUrl(value = "") {
  const text = String(value || "").trim();
  if (!text) return "";
  try {
    const url = new URL(text);
    url.hash = "";
    url.search = "";
    return url.toString().replace(/\/$/, "").toLowerCase();
  } catch {
    return text.replace(/[?#].*$/, "").replace(/\/$/, "").toLowerCase();
  }
}

if (require.main === module) {
  main().catch((error) => {
    writeStderr(error?.stack || error);
    process.exit(1);
  });
}

module.exports = {
  countReviewDecisions,
  parseArgs,
  readReviewPlanFile,
  readStoredEvidencePages,
  selectTargets,
  summarizeResult,
  writeReviewPlanFile
};
