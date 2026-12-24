"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const repoRoot = path.join(__dirname, "..");

test("financing report worker checks due jobs on startup without config gate", () => {
  const source = read("scripts/financing-report-worker.mjs");
  const runtime = read("scripts/financing-report-scheduler-runtime.js");
  assert.match(source, /createFinancingReportSchedulerRuntime/);
  assert.match(runtime, /tick\("startup"\)/);
  assert.doesNotMatch(runtime, /runOnStart\s*===\s*"1"/);
});

test("financing report worker sends weekly emails only after research and publish", () => {
  const workerSource = read("scripts/financing-report-worker.mjs");
  const source = read("scripts/financing-report-job-executor.js");
  const weeklyBody = source.slice(source.indexOf("async function runWeeklyReport"), source.indexOf("async function runChinaTrendReport"));
  assert.match(workerSource, /createFinancingReportJobExecutor/);
  assert.match(source, /listScheduledWeeklyFinancingVariants/);
  assert.match(weeklyBody, /for \(const variant of listScheduledWeeklyFinancingVariants\(\)\)/);
  assert.match(weeklyBody, /isCompletedWeeklyVariant/);
  assert.equal(countMatches(weeklyBody, /scripts\/weekly-financing-digest\.mjs/g), 1);
  assert.equal(countMatches(weeklyBody, /"--run-research"/g), 1);
  assert.match(weeklyBody, /--research-run-key=\$\{job\.key\}:\$\{variant\}/);
  assert.equal(countMatches(weeklyBody, /scripts\/publish-weekly-financing-brief\.mjs/g), 1);
  assert.equal(countMatches(weeklyBody, /scripts\/send-weekly-financing-email\.mjs/g), 1);
  assert.match(weeklyBody, /--entry-id=\$\{entryId\}/);
  assert.equal(weeklyBody.indexOf("scripts/weekly-financing-digest.mjs") < weeklyBody.indexOf("scripts/publish-weekly-financing-brief.mjs"), true);
  assert.equal(weeklyBody.indexOf("scripts/publish-weekly-financing-brief.mjs") < weeklyBody.indexOf("scripts/send-weekly-financing-email.mjs"), true);
  assert.equal(weeklyBody.includes("\"--send-email\""), false);
  assert.equal(weeklyBody.includes("\"--send-test\""), false);
  assert.match(source, /digest\?\.email\?\.status === "queued"/);
  assert.match(source, /digest\?\.publication\?\.status === "published"/);
  const publishScript = read("scripts/publish-weekly-financing-brief.mjs");
  assert.match(publishScript, /WEEKLY_FINANCING_DURABLE_DELIVERY_ENABLED/);
  assert.match(publishScript, /createWeeklyFinancingBriefPublicationService/);
  const publicationService = read("weekly-financing/weekly-financing-brief-publication-service.js");
  assert.match(publicationService, /status: "queued"/);
  assert.match(publicationService, /entryRevision: Number\(committed\.entryRevision/);
});

test("financing report worker runs each monthly variant through the generic trend pipeline", () => {
  const workerSource = read("scripts/financing-report-worker.mjs");
  const source = read("scripts/financing-report-job-executor.js");
  const monthlyBody = source.slice(source.indexOf("async function runMonthlyTrendReport"), source.indexOf("async function runNodeScript"));
  const reportScript = read("scripts/financing-trend-report.mjs");
  const reportRunner = read("financing-trends/monthly-financing-report-runner.mjs");
  const stageService = read("financing-trends/monthly-financing-report-stage-service.mjs");
  const inputReader = read("financing-trends/monthly-financing-report-input-reader.js");
  const stepList = read("financing-trends/monthly-financing-report-step-list.js");

  assert.match(workerSource, /createFinancingReportJobExecutor/);
  assert.match(source, /job\.kind === "monthly"\) return runMonthlyTrendReport\(job/);
  assert.match(monthlyBody, /scripts\/financing-trend-report\.mjs/);
  assert.match(monthlyBody, /--variant=\$\{job\.variant\}/);
  assert.match(reportRunner, /createMonthlyFinancingReportInputReader/);
  assert.match(inputReader, /readUsCompanyRadarState/);
  assert.match(inputReader, /readUsCompanyRecords/);
  assert.doesNotMatch(inputReader, /readState/);
  assert.match(reportRunner, /createMonthlyFinancingReportStages/);
  assert.match(stageService, /includePublishedUsCompanyRecords/);
  assert.match(stageService, /createFinancingReportClassificationService/);
  assert.match(stageService, /\["ai", "healthcare"\]\.includes\(variant\)/);
  assert.match(stageService, /buildReportManifest/);
  assert.match(reportRunner, /createMonthlyFinancingResearchAuditService/);
  assert.match(reportScript, /createAuditEventAppender/);
  assert.doesNotMatch(reportScript, /store\.appendAuditEvent/);
  assert.match(stageService, /buildMonthlyFinancingResearchDecision/);
  assert.match(stageService, /factAudit/);
  assert.match(stepList, /stage\("render", \["evidence"\]\)/);
  assert.match(stageService, /topic-classifications\.json/);
  assert.match(stageService, /report-manifest\.json/);
  assert.match(reportScript, /MONTHLY_FINANCING_DURABLE_DELIVERY_ENABLED/);
  assert.match(stageService, /buildMonthlyFinancingDeliveryKinds/);
});

test("report delivery worker isolates weekly and monthly publication delivery", () => {
  const source = read("scripts/report-delivery-worker.mjs");
  assert.match(source, /createPostgresReportingRuntimeStorage/);
  assert.match(source, /createPostgresRuntimeStorage:\s*createPostgresReportingRuntimeStorage/);
  assert.match(source, /createReportingModule/);
  assert.match(source, /reportingRunner\.jobTypes/);
  assert.match(source, /reportingRunner\.createRunner/);
  assert.match(source, /createMonthlyFinancingPublicationEmailAdapter/);
  assert.match(source, /createWeeklyFinancingService/);
  assert.match(source, /REPORTING_MODULE_CAPABILITIES\.WEEKLY_FINANCING_GENERATION\]: weeklyService/);
  assert.match(source, /createOpenDeepResearchClient/);
  assert.match(source, /runTrendReport:\s*\(args, \{ signal \}/);
  assert.match(source, /monthlyFinancingReportRunner\.run\(args/);
  assert.match(source, /createWeeklyFinancingScheduledRunner/);
  assert.match(source, /runWeeklyScheduledReport:/);
  assert.match(source, /getConfig: getReportDeliverySchedulerConfig/);
  assert.doesNotMatch(source, /getConfig: getFinancingReportWorkerConfig/);
  assert.doesNotMatch(source.slice(source.indexOf("function createReportScheduler")), /createFinancingReportJobExecutor/);
  assert.match(source, /getEntryVersionByNumber\(entryId, entryRevision\)/);
  assert.match(source, /MINIMUM_JOB_STALE_RUNNING_MS/);
  assert.match(source, /DEFAULT_JOB_STALE_RUNNING_MS/);
  assert.doesNotMatch(source, /listEntryVersions\(entryId/);
});

test("knowledge maintenance worker uses its composed storage ports", () => {
  const source = read("scripts/knowledge-maintenance-worker.mjs");
  assert.match(source, /createPostgresMaintenanceRuntimeStorage/);
  assert.match(source, /createPostgresRuntimeStorage:\s*createPostgresMaintenanceRuntimeStorage/);
  assert.match(source, /createKnowledgeMaintenanceIdentityRuntime\(coreRuntime\.identityProjectionStorage\)/);
  assert.match(source, /coreRuntime\.outboxStore/);
  assert.match(source, /coreRuntime\.inboxStore/);
  assert.doesNotMatch(source, /store\.query/);
  assert.doesNotMatch(source, /store\.withClient/);
});

test("weekly financing email script sends existing digest output", () => {
  const source = read("scripts/send-weekly-financing-email.mjs");
  assert.match(source, /sendExistingDigestEmail/);
  assert.match(source, /createEntryPdfService/);
  assert.match(source, /createEntryContentStore/);
  assert.match(source, /entryContentStore:\s*createEntryContentStore\(\{\s*dataDir\s*\}\)/);
  assert.match(source, /entryId/);
  assert.doesNotMatch(source, /generateDigest/);
});

test("weekly financing digest script delegates generation to the domain service", () => {
  const source = read("scripts/weekly-financing-digest.mjs");
  assert.match(source, /createWeeklyFinancingService/);
  assert.match(source, /service\.runResearchForDigest/);
  assert.match(source, /service\.generateDigest/);
  assert.match(source, /createAuditEventAppender/);
  assert.doesNotMatch(source, /collectWeeklyFinancingEvents/);
  assert.doesNotMatch(source, /buildWeeklyDigest/);
  assert.doesNotMatch(source, /createWeeklyFinancingResearchService/);
});

function read(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), "utf8");
}

function countMatches(source, pattern) {
  return Array.from(source.matchAll(pattern)).length;
}
