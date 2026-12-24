import path from "node:path";
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";

import {
  buildFallbackManifest,
  buildTopicClassificationSummary,
  projectManifestMetadata
} from "./monthly-financing-report-output.mjs";
import { readJson, readText, withoutReport, writeJson } from "./monthly-financing-report-io.mjs";

const require = createRequire(import.meta.url);
const { collectWeeklyFinancingEvents } = require("../weekly-financing/weekly-financing-data-service.js");
const {
  buildMonthlyFinancingTrendDigest,
  buildMonthlyFinancingTrendPrompt,
  inspectMonthlyFinancingTrendReport,
  normalizeMonthlyFinancingTrendReportHeadings
} = require("./monthly-financing-trend-service.js");
const { resolveFinancingGrowthWindow } = require("./financing-growth-series.js");
const {
  buildMonthlyFinancingResearchDecision
} = require("./monthly-financing-research-audit-service.js");
const {
  createFinancingReportClassificationService
} = require("../financing-classification/financing-report-classification-service.js");
const {
  createFinancingInvestmentThemeService,
  createFinancingReportChartPlanService
} = require("../financing-analysis/public.js");
const {
  createMonthlyFinancingCompanyContextService
} = require("./monthly-financing-company-context-service.js");
const { buildMonthlyFinancingDeliveryKinds } = require("./monthly-financing-report-record-builder.js");
const {
  createMonthlyFinancingReportEvidenceStage
} = require("./monthly-financing-report-evidence.js");
const { createMonthlyFinancingReportSteps } = require("./monthly-financing-report-step-list.js");
const {
  MONTHLY_FINANCING_REPORT_PIPELINE_DEFINITION
} = require("./monthly-financing-report-pipeline-definition.js");

export function createMonthlyFinancingReportStages(context = {}) {
  assertContext(context);
  return createMonthlyFinancingReportSteps({
    collect: () => collectStage(context),
    classify: (collected) => classifyStage(context, collected),
    digest: (classified) => digestStage(context, classified),
    themes: (classified, digested) => themesStage(context, classified, digested),
    "industry-snapshot": (classified, themed) => industrySnapshotStage(context, classified, themed),
    "company-context": (themed) => companyContextStage(context, themed),
    charts: (classified, contextualized) => chartsStage(context, classified, contextualized),
    research: (charted) => researchStage(context, charted),
    audit: (charted, researched) => auditStage(context, charted, researched),
    evidence: createMonthlyFinancingReportEvidenceStage({
      reportId: context.id,
      inputRevision: context.inputRevision,
      designVersion: MONTHLY_FINANCING_REPORT_PIPELINE_DEFINITION.designVersion,
      promptVersion: "monthly-financing-trend-v1",
      modelRevision: context.modelRevision
    }),
    render: (audited) => renderStage(context, audited),
    persist: (charted, audited) => persistStage(context, charted, audited),
    publish: (charted, audited) => publishStage(context, charted, audited)
  });
}

async function collectStage(context) {
  const { variant, variantConfig, window, initialInput, outputDir } = context;
  const reportTopic = ["ai", "healthcare"].includes(variant) ? variant : "";
  const collectedEvents = collectWeeklyFinancingEvents(initialInput, {
    from: window.fromDate,
    to: window.toDate,
    region: variantConfig.region,
    variant,
    includePublishedUsCompanyRecords: variantConfig.includePublishedUsCompanyRecords,
    deferTopicClassification: variant === "healthcare"
  });
  const growthWindow = resolveFinancingGrowthWindow({ period: "monthly", to: window.toDate });
  const collectedGrowthEvents = collectWeeklyFinancingEvents(initialInput, {
    from: growthWindow.from,
    to: growthWindow.to,
    region: variantConfig.region,
    variant,
    includeBackfill: false,
    includePublishedUsCompanyRecords: variantConfig.includePublishedUsCompanyRecords,
    deferTopicClassification: variant === "healthcare"
  });
  await writeJson(path.join(outputDir, "collected-events.json"), collectedEvents);
  await writeJson(path.join(outputDir, "collected-growth-events.json"), collectedGrowthEvents);
  return { collectedEvents, collectedGrowthEvents, reportTopic, growthWindow };
}

async function classifyStage(context, collected) {
  const { reportTopic, collectedEvents, collectedGrowthEvents, growthWindow } = collected;
  const topicResult = reportTopic ? await classifyTopicEvents(context, collectedEvents, reportTopic) : null;
  const growthTopicResult = reportTopic ? await classifyTopicEvents(context, collectedGrowthEvents, reportTopic, {
    from: growthWindow.from,
    to: growthWindow.to,
    reportKind: "monthly_growth"
  }) : null;
  const events = topicResult?.ok ? topicResult.events : (reportTopic ? [] : collectedEvents);
  const growthEvents = growthTopicResult?.ok
    ? growthTopicResult.events
    : (reportTopic ? [] : collectedGrowthEvents);
  await writeJson(path.join(context.outputDir, "events.json"), events);
  if (reportTopic) await writeClassificationArtifacts(context, collectedEvents, reportTopic, topicResult);
  return { events, growthEvents, reportTopic, topicResult, growthTopicResult, collectedEvents };
}

async function writeClassificationArtifacts(context, collectedEvents, reportTopic, topicResult) {
  await writeJson(path.join(context.outputDir, "topic-classifications.json"),
    topicResult?.annotatedEvents || collectedEvents);
  await writeJson(path.join(context.outputDir, "report-manifest.json"),
    topicResult?.manifest || buildFallbackManifest({ topic: reportTopic, result: topicResult, window: context.window }));
}

async function digestStage(context, classified) {
  const { events, growthEvents, reportTopic, topicResult, growthTopicResult, collectedEvents } = classified;
  const { args, variant, window } = context;
  const digest = {
    ...buildMonthlyFinancingTrendDigest(events, {
      variant,
      from: window.fromDate,
      to: window.toDate,
      topAmountLimit: Number(args.topAmountLimit || args["top-amount-limit"] || 30) || 30,
      earlyStageLimit: Number(args.earlyStageLimit || args["early-stage-limit"] || 30) || 30,
      recentLimit: Number(args.recentLimit || args["recent-limit"] || 60) || 60,
      growthEvents,
      growthUnavailableWarning: reportTopic && !growthTopicResult?.ok
        ? growthTopicResult?.error || "历史样本主题分类失败，增长图表暂不可用。"
        : ""
    }),
    ...(reportTopic ? {
      topicClassification: buildTopicClassificationSummary(topicResult, collectedEvents),
      classificationManifest: projectManifestMetadata(topicResult?.manifest)
    } : {})
  };
  await writeJson(path.join(context.outputDir, "digest.json"), digest);
  return { digest };
}

async function themesStage(context, classified, digested) {
  const result = await createFinancingInvestmentThemeService(modelDeps(context)).analyzeThemes({
    events: classified.events,
    reportKind: "monthly",
    variant: context.variant,
    from: context.window.fromDate,
    to: context.window.toDate,
    hasHistoricalBaseline: false
  });
  const digest = { ...digested.digest, investmentThemes: result.analysis };
  await writeJson(path.join(context.outputDir, "investment-themes.json"), result.analysis);
  await writeJson(path.join(context.outputDir, "digest.json"), digest);
  return { digest };
}

async function industrySnapshotStage(context, classified, themed) {
  const snapshot = context.industryResearchSnapshotService.buildSnapshot({
    reportKind: "monthly",
    variant: context.variant,
    from: context.window.fromDate,
    to: context.window.toDate,
    events: classified.events,
    financingGrowth: themed.digest.financingGrowth,
    investmentThemes: themed.digest.investmentThemes,
    priorTheses: [],
    taxonomyVersion: resolveTaxonomyVersion(classified.topicResult?.manifest),
    inputRevision: context.inputRevision,
    generatedAt: themed.digest.generatedAt
  });
  const digest = { ...themed.digest, industryResearch: snapshot };
  await writeJson(path.join(context.outputDir, "industry-research-snapshot.json"), snapshot);
  await writeJson(path.join(context.outputDir, "digest.json"), digest);
  return { digest };
}

async function companyContextStage(context, themed) {
  const companyResearchContext = await createMonthlyFinancingCompanyContextService({
    readUsCompanySourcesByCompanyIds: (companyIds) => context.store.readUsCompanySourcesByCompanyIds(companyIds)
  }).buildCompanyContext({
    digest: themed.digest,
    entries: context.initialInput.entries,
    usCompanies: context.initialInput.usCompanies,
    sources: context.initialInput.sources
  });
  const digest = { ...themed.digest, companyResearchContext };
  await writeJson(path.join(context.outputDir, "company-context.json"), companyResearchContext);
  await writeJson(path.join(context.outputDir, "digest.json"), digest);
  return { digest };
}

async function chartsStage(context, classified, contextualized) {
  const result = await createFinancingReportChartPlanService(modelDeps(context)).planCharts({
    events: classified.events,
    reportKind: "monthly",
    variant: context.variant,
    from: context.window.fromDate,
    to: context.window.toDate
  });
  const digest = { ...contextualized.digest, reportCharts: result.plan };
  await writeJson(path.join(context.outputDir, "report-charts.json"), result.plan);
  await writeJson(path.join(context.outputDir, "digest.json"), digest);
  return { digest };
}

async function researchStage(context, charted) {
  const prompt = buildMonthlyFinancingTrendPrompt(charted.digest, { variant: context.variant });
  await writeFile(path.join(context.outputDir, "research-prompt.md"), prompt, "utf8");
  const existingResult = await readJson(path.join(context.outputDir, "research-result.json"), null);
  const existingReport = normalizeMonthlyFinancingTrendReportHeadings(
    await readText(path.join(context.outputDir, "research-report.md")),
    { variant: context.variant }
  );
  if (!context.shouldRunResearch) {
    const sources = await readJson(path.join(context.outputDir, "research-sources.json"), existingResult?.sources || []);
    return { report: existingReport, researchResult: { ...(existingResult || {}), sources }, prompt };
  }
  const researchResult = await runOpenDeepResearch(context, prompt);
  return { report: researchResult.report || "", researchResult, prompt };
}

async function auditStage(context, charted, researched) {
  if (!String(researched.report || "").trim()) return emptyResearchResult(researched);
  const researchResult = await assessMonthlyResearch(context, {
    reportText: researched.report,
    sources: researched.researchResult?.sources || [],
    baseResult: researched.researchResult || {},
    trendDigest: charted.digest
  });
  await writeFile(path.join(context.outputDir, "research-report.md"), `${researched.report}\n`, "utf8");
  await writeJson(path.join(context.outputDir, "research-result.json"), withoutReport(researchResult));
  return { ...researched, researchResult };
}

function emptyResearchResult(researched) {
  return {
    ...researched,
    researchResult: {
      ...researched.researchResult,
      ok: false,
      status: "no_content",
      error: "研究正文为空"
    }
  };
}

async function renderStage(context, audited) {
  const report = normalizeMonthlyFinancingTrendReportHeadings(audited.report || "", { variant: context.variant });
  if (report.trim()) await writeFile(path.join(context.outputDir, "final-report.md"), `${report}\n`, "utf8");
  return { ...audited, report };
}

async function persistStage(context, charted, audited) {
  if (!String(audited.report || "").trim()) {
    if (context.shouldPublish) throw new Error("Research report not found. Run with --run-research before --publish.");
    return { draft: null, disposition: "no_content" };
  }
  const draft = await context.reportPersistenceService.preserveDraft(reportRecordInput(context, charted, audited));
  return { draft, disposition: audited.researchResult?.ok ? "publishable" : "retained_for_review" };
}

async function publishStage(context, charted, audited) {
  if (!context.shouldPublish) return { published: null, disposition: "not_requested" };
  if (audited.researchResult?.ok === false) return { published: null, disposition: "retained_for_review" };
  const published = await context.reportPersistenceService.publish(reportRecordInput(context, charted, audited));
  return { published, disposition: "published" };
}

function reportRecordInput(context, charted, audited) {
  return {
    id: context.id,
    title: String(context.args.title || charted.digest.title
      || `${context.variantConfig.entryTitle}（${charted.digest.from} 至 ${charted.digest.to}）`).trim(),
    report: audited.report,
    digest: charted.digest,
    researchResult: audited.researchResult,
    evidenceBundle: audited.evidenceBundle,
    evidenceArtifactRef: audited.evidenceArtifactRef,
    variant: context.variant,
    variantConfig: {
      ...context.variantConfig,
      deliveryKinds: buildMonthlyFinancingDeliveryKinds(context.durableDeliveryEnabled)
    },
    outputDir: context.outputDir
  };
}

async function classifyTopicEvents(context, events = [], topic = "", options = {}) {
  return createFinancingReportClassificationService({
    postgresWikiStore: context.store,
    ...modelDeps(context)
  }).buildReportManifest({
    events,
    topic,
    reportKind: options.reportKind || "monthly",
    from: options.from || context.window.fromDate,
    to: options.to || context.window.toDate
  });
}

async function runOpenDeepResearch(context, prompt) {
  const client = context.openDeepResearchClient;
  if (!client.isEnabled()) return retainDisabledResearch(context.outputDir);
  try {
    const startedAt = new Date().toISOString();
    const result = await client.runResearch({
      prompt,
      signal: context.signal,
      usageDomain: "投融资报告",
      usageOperation: "monthly_financing_open_deep_research"
    });
    const report = normalizeMonthlyFinancingTrendReportHeadings(result.report || "", { variant: context.variant });
    const payload = buildResearchPayload(result, report, startedAt);
    await writeFile(path.join(context.outputDir, "research-report.md"), `${report}\n`, "utf8");
    await writeJson(path.join(context.outputDir, "research-sources.json"), payload.sources);
    await writeJson(path.join(context.outputDir, "research-result.json"), withoutReport(payload));
    return payload;
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    const failed = { ok: false, status: "failed", error: error.message || String(error) };
    await writeJson(path.join(context.outputDir, "research-result.json"), failed);
    return failed;
  }
}

async function retainDisabledResearch(outputDir) {
  const skipped = {
    ok: false,
    status: "skipped",
    skipped: true,
    error: "Open Deep Research 未配置：缺少 OPEN_DEEP_RESEARCH_API_URL"
  };
  await writeJson(path.join(outputDir, "research-result.json"), skipped);
  return skipped;
}

function buildResearchPayload(result, report, startedAt) {
  return {
    ...result,
    ok: Boolean(report.trim()),
    status: report.trim() ? "research_complete" : "no_content",
    error: report.trim() ? "" : "Open Deep Research 未返回正文",
    threadId: result.threadId || "",
    assistantId: result.assistantId || "",
    sourceCount: Array.isArray(result.sources) ? result.sources.length : 0,
    sources: Array.isArray(result.sources) ? result.sources : [],
    report,
    startedAt,
    completedAt: new Date().toISOString()
  };
}

async function assessMonthlyResearch(context, {
  reportText = "",
  sources = [],
  baseResult = {},
  trendDigest = {}
} = {}) {
  const quality = inspectMonthlyFinancingTrendReport(reportText, {
    variant: context.variant,
    companyResearchContext: trendDigest.companyResearchContext,
    generation: baseResult
  });
  const factAudit = quality.ok
    ? await context.monthlyResearchAuditService.auditReport({
      digest: trendDigest,
      report: reportText,
      sources,
      variant: context.variant
    })
    : { auditUnavailable: false, issues: [], contentIssues: [], blockingIssues: [], warnings: [] };
  return {
    ...baseResult,
    ...buildMonthlyFinancingResearchDecision({ quality, factAudit }),
    factAudit,
    report: reportText
  };
}

function modelDeps(context) {
  return {
    structuredJsonModelService: context.structuredJsonModelService,
    appendAuditEvent: context.appendAuditEvent
  };
}

function resolveTaxonomyVersion(manifest = null) {
  const assessments = Array.isArray(manifest?.assessments) ? manifest.assessments : [];
  return String(assessments.find((item) => item?.taxonomyVersion)?.taxonomyVersion || "unversioned");
}

function assertContext(context) {
  for (const key of [
    "appendAuditEvent",
    "industryResearchSnapshotService",
    "monthlyResearchAuditService",
    "openDeepResearchClient",
    "reportPersistenceService",
    "store",
    "structuredJsonModelService"
  ]) {
    if (!context[key]) throw new TypeError(`monthly financing report context required: ${key}`);
  }
}
