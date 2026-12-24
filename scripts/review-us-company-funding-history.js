#!/usr/bin/env node
"use strict";

const path = require("node:path");
const { writeStdout, writeStderr } = require("../shared/cli-output.js");
const { loadEnvFile, getModelConfig } = require("../shared/runtime-config.js");
const { createPostgresFundingRepairRuntimeStorage } = require("../storage/data-access/postgres-runtime-data-access.js");
const { fundingClaimsFromEvents } = require("../us-company/funding/funding-claim-model.js");
const { createUsCompanyFundingService } = require("../us-company/funding/us-company-funding-service.js");
const { createHistoricalFundingReviewAiService } = require("../us-company/funding/historical-funding-review-ai-service.js");
const { buildUsCompanyVersionSnapshot } = require("../us-company/funding/funding-version-service.js");
const { buildPipelineInputRevision } = require("../shared/pipeline-stage-checkpoint-service.js");
const {
  createHistoricalFundingReviewBatchService
} = require("../us-company/funding/historical-funding-review-batch-service.js");
const { createServices } = require("./supplement-us-company-financing.js");
const { verifyDeploymentWriteTarget } = require("./deployment-write-guard.js");

const ROOT_DIR = path.resolve(__dirname, "..");
const MAX_EXECUTE_TARGETS = 20;

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.execute) {
    const guard = verifyDeploymentWriteTarget({
      rootDir: ROOT_DIR,
      expectedCommit: options.expectedCommit
    });
    if (!guard.ok) throw new Error(guard.error);
  }
  await loadEnvFile(path.join(ROOT_DIR, ".env"));
  const { dataAccess: store, webPageCorpusStore } = createPostgresFundingRepairRuntimeStorage({});
  if (!store.isEnabled()) throw new Error("DATABASE_URL is not configured");
  const appendAuditEvent = async (type, detail) => store.recordAuditEvent?.({ id: auditId(), type, at: new Date().toISOString(), detail });
  try {
    await store.ensureSchema();
    const { runtime, reviewService, fundingService } = createHistoricalFundingReviewRuntime({
      appendAuditEvent,
      store,
      webPageCorpusStore
    });
    const companies = selectTargets(await store.readUsCompanyRecords(), options);
    const batchService = createHistoricalFundingReviewBatchService({ store, reviewCompany });
    const model = getModelConfig();
    const result = await batchService.run({
      companies,
      options,
      modelRevision: [model.provider || model.providerId, model.model].filter(Boolean).join(":"),
      reviewDeps: { store, runtime, reviewService, fundingService, appendAuditEvent }
    });
    writeStdout(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  } finally {
    await store.close?.().catch(() => {});
  }
}

function createHistoricalFundingReviewRuntime({ appendAuditEvent, store, webPageCorpusStore }) {
  const runtime = createServices({ appendAuditEvent, store, webPageCorpusStore });
  return {
    runtime,
    reviewService: createHistoricalFundingReviewAiService({
      getModelConfig,
      appendAuditEvent,
      signalWithTimeout: runtime.signalWithTimeout
    }),
    fundingService: createUsCompanyFundingService()
  };
}

async function reviewCompany(company, {
  store,
  runtime,
  reviewService,
  fundingService,
  options,
  appendAuditEvent,
  signal = null,
  resumeCheckpoint = null,
  onStageCheckpoint = async () => {}
}) {
  const current = await store.readUsCompanyById(company.id) || company;
  const bundle = fundingService.build(current);
  const sources = await store.readUsCompanySources(company.id);
  const pages = await loadEvidencePages(bundle.canonicalEvents, sources, runtime.crawlerService, { signal });
  signal?.throwIfAborted?.();
  const evidenceRevision = buildEvidenceRevision(pages);
  await onStageCheckpoint({
    stage: "evidence_prepared",
    evidenceRevision,
    evidence: pages.map((page) => ({
      url: page.url || "",
      fetchStatus: page.fetchStatus || "",
      fetchError: page.fetchError || ""
    }))
  });
  signal?.throwIfAborted?.();
  const cachedReview = resumeCheckpoint?.modelReview;
  const reusedReview = cachedReview?.evidenceRevision === evidenceRevision && Array.isArray(cachedReview.reviews);
  const reviewResult = reusedReview
    ? { ok: true, reviews: cachedReview.reviews }
    : await reviewService.reviewCompanyFunding(current, bundle.canonicalEvents, pages, {
        actor: "scripts/review-us-company-funding-history",
        signal
      });
  if (!reviewResult.ok) return { id: company.id, title: company.title, ok: false, written: false, error: reviewResult.error };
  const reviews = reviewResult.reviews || [];
  if (!reusedReview) {
    signal?.throwIfAborted?.();
    await onStageCheckpoint({
      stage: "model_review_completed",
      modelReview: { evidenceRevision, reviews }
    });
  }
  const reviewedEvents = reviews.filter((review) => review.event).map((review) => review.event);
  const claims = fundingClaimsFromEvents({ id: company.id, fundingEvents: reviewedEvents });
  const next = fundingService.apply({
    ...current,
    fundingEvents: reviewedEvents,
    fundingFactsVersion: 1,
    fundingClaims: claims
  });
  let written = false;
  if (options.execute) {
    signal?.throwIfAborted?.();
    const writeCompleted = resumeCheckpoint?.writeCompleted?.evidenceRevision === evidenceRevision;
    if (writeCompleted) {
      written = true;
    } else if (!store.commitUsCompanyFundingCorrection) {
      return { id: company.id, title: company.title, ok: false, written: false, error: "atomic US company funding review store required" };
    } else {
      const write = await store.commitUsCompanyFundingCorrection({
        company: next,
        fundingBundle: {
          claims: next.fundingClaims,
          canonicalEvents: next.canonicalFundingEvents,
          projection: next.fundingProjection
        },
        version: {
          snapshot: buildUsCompanyVersionSnapshot(current),
          reason: "US 公司融资历史语义复核前快照",
          actor: "scripts/review-us-company-funding-history",
          source: "us_company_historical_funding_review",
          createdAt: next.updatedAt || new Date().toISOString()
        },
        meta: {
          companyId: company.id,
          updatedAt: next.updatedAt || current.updatedAt,
          status: next.status || current.status || "已发布"
        }
      });
      if (write?.ok === false) return { id: company.id, title: company.title, ok: false, written: false, error: write.error };
      written = true;
      await onStageCheckpoint({
        stage: "write_completed",
        writeCompleted: {
          evidenceRevision,
          sourceRevision: next.fundingProjection?.sourceRevision || "",
          versionId: write.versionId || ""
        }
      });
      await appendAuditEvent("us_company.historical_funding_review.applied", {
        actor: "scripts/review-us-company-funding-history",
        companyId: company.id,
        companyName: company.title,
        decisions: countDecisions(reviews),
        pages: pages.length,
        sourceRevision: next.fundingProjection?.sourceRevision || "",
        versionId: write.versionId || ""
      }).catch(() => {});
    }
  }
  return {
    id: company.id,
    title: company.title,
    ok: true,
    written,
    pages: pages.length,
    beforeEvents: bundle.canonicalEvents.length,
    afterEvents: next.canonicalFundingEvents.length,
    projectedRounds: next.fundingProjection?.formattedSections?.["融资历史"]?.rounds?.length || 0,
    investorTypes: countInvestorTypes(next.canonicalFundingEvents),
    decisions: countDecisions(reviews),
    reviewPreview: reviews.slice(0, 20).map((review) => ({
      eventId: review.eventId,
      decision: review.decision,
      reason: review.reason || "",
      date: review.event?.date || "",
      investors: (review.event?.investorEntities || review.event?.investors || []).map((investor) => ({
        name: investor?.name || investor,
        entityType: investor?.entityType || "unknown",
        role: investor?.role || ""
      }))
    }))
  };
}

async function loadEvidencePages(events = [], sources = [], crawlerService, { signal = null } = {}) {
  const storedByUrl = new Map((Array.isArray(sources) ? sources : []).map((source) => [normalizeUrl(source.url), {
    url: source.url,
    title: source.title || "",
    text: buildEvidencePageText(source)
  }]));
  const urlByKey = new Map(events.flatMap((event) => [
    event.sourceUrl,
    ...(Array.isArray(event.sourceRefs) ? event.sourceRefs.map((ref) => ref?.url) : [])
  ]).filter(Boolean).map((url) => [normalizeUrl(url), url]));
  const pages = [];
  for (const [urlKey, originalUrl] of urlByKey) {
    const stored = storedByUrl.get(urlKey);
    let fetched = null;
    let fetchError = "";
    if (isHttpUrl(originalUrl)) {
      try {
        fetched = await crawlerService.fetchPublicPage(originalUrl, { signal });
      } catch (error) {
        if (signal?.aborted) throw error;
        fetchError = error?.message || String(error);
        fetched = null;
      }
    }
    const fetchedText = buildEvidencePageText(fetched);
    const combinedText = buildEvidencePageText({ rawMarkdown: fetchedText, text: stored?.text || "" });
    if (combinedText.length >= 20) pages.push({
      ...(stored || {}),
      ...(fetched || {}),
      url: fetched?.url || stored?.url || originalUrl,
      title: fetched?.title || stored?.title || "",
      text: combinedText,
      fetchStatus: fetchedText ? "refreshed" : (stored?.text ? "stored_fallback" : "unavailable"),
      fetchError
    });
  }
  return pages;
}

function isHttpUrl(value = "") {
  try {
    return ["http:", "https:"].includes(new URL(String(value || "")).protocol);
  } catch {
    return false;
  }
}

function buildEvidencePageText(page = {}) {
  page ||= {};
  const seen = new Set();
  return [page.publishedAt, page.data?.publishedAt, page.rawMarkdown, page.data?.rawMarkdown, page.text, page.rawText, page.content, page.data?.text]
    .map((value) => String(value || "").trim())
    .filter((value) => value && !seen.has(value) && seen.add(value))
    .join("\n\n")
    .slice(0, 20000);
}

function buildEvidenceRevision(pages = []) {
  return buildPipelineInputRevision(pages.map((page) => ({
    url: normalizeUrl(page.url),
    title: String(page.title || ""),
    text: String(page.text || "")
  })));
}

function parseArgs(argv = []) {
  const options = {
    execute: false,
    all: false,
    ids: [],
    names: [],
    limit: 20,
    expectedCommit: "",
    maxBatchMs: 10 * 60 * 1000,
    maxCompanyMs: 2 * 60 * 1000,
    maxCompanyAttempts: 2
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--execute") options.execute = true;
    else if (arg === "--dry-run") options.execute = false;
    else if (arg === "--all") options.all = true;
    else if (arg === "--id") options.ids.push(String(argv[++index] || "").trim());
    else if (arg === "--name") options.names.push(String(argv[++index] || "").trim());
    else if (arg === "--limit") options.limit = Math.max(1, Number.parseInt(argv[++index], 10) || 1);
    else if (arg === "--max-batch-seconds") options.maxBatchMs = secondsToMs(argv[++index], 10 * 60);
    else if (arg === "--max-company-seconds") options.maxCompanyMs = secondsToMs(argv[++index], 2 * 60);
    else if (arg === "--max-company-attempts") options.maxCompanyAttempts = Math.max(1, Number.parseInt(argv[++index], 10) || 1);
    else if (arg === "--expected-commit") options.expectedCommit = String(argv[++index] || "").trim();
    else if (arg === "--help" || arg === "-h") options.help = true;
  }
  options.ids = options.ids.filter(Boolean);
  options.names = options.names.filter(Boolean);
  if (options.help) {
    writeStdout("Usage: node scripts/review-us-company-funding-history.js [--dry-run] [--all|--id ID|--name NAME] [--limit N] [--max-batch-seconds N] [--max-company-seconds N] [--max-company-attempts N]\n       node scripts/review-us-company-funding-history.js --execute --id ID|--name NAME --expected-commit SHA");
    process.exit(0);
  }
  if (!options.all && !options.ids.length && !options.names.length) throw new Error("Choose --all, --id, or --name");
  if (options.execute && !options.ids.length && !options.names.length) throw new Error("--execute requires explicit --id or --name targets");
  if (options.execute && options.limit > MAX_EXECUTE_TARGETS) throw new Error(`--execute supports at most ${MAX_EXECUTE_TARGETS} targets per run`);
  if (options.execute && !/^[a-f0-9]{40}$/i.test(options.expectedCommit)) throw new Error("--execute requires an exact --expected-commit");
  return options;
}

function secondsToMs(value, fallbackSeconds) {
  return Math.max(1, Number.parseInt(value, 10) || fallbackSeconds) * 1000;
}

function selectTargets(companies = [], options = {}) {
  const ids = new Set(options.ids.map(normalizeLookup));
  const names = new Set(options.names.map(normalizeLookup));
  const selected = companies.filter((company) => options.all || [company.id, company.title, company.nameEn].map(normalizeLookup).some((value) => ids.has(value) || names.has(value)));
  return options.limit ? selected.slice(0, options.limit) : selected;
}

function countDecisions(reviews = []) {
  const counts = { accept: 0, repair: 0, reject: 0, unresolved: 0 };
  for (const review of reviews) counts[review.decision] = (counts[review.decision] || 0) + 1;
  return counts;
}

function countInvestorTypes(events = []) {
  const counts = { organization: 0, person: 0, unknown: 0 };
  for (const event of events) for (const investor of Array.isArray(event.investors) ? event.investors : []) {
    const type = investor?.entityType || "unknown";
    counts[type] = (counts[type] || 0) + 1;
  }
  return counts;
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

function normalizeLookup(value = "") {
  return String(value || "").trim().toLowerCase();
}

function auditId() {
  return `audit_us_funding_review_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

if (require.main === module) main().catch((error) => { writeStderr(error?.stack || error); process.exit(1); });

module.exports = {
  auditId,
  countDecisions,
  createHistoricalFundingReviewRuntime,
  loadEvidencePages,
  parseArgs,
  reviewCompany,
  selectTargets
};
