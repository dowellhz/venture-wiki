"use strict";

const { resultFromBoolean } = require("../shared/result.js");
const { createFinancingReportClassificationService } = require("../financing-classification/financing-report-classification-service.js");
const {
  createFinancingInvestmentThemeService,
  createFinancingReportChartPlanService
} = require("../financing-analysis/public.js");
const {
  buildFinancingGrowthSeries,
  resolveFinancingGrowthWindow
} = require("../financing-trends/financing-growth-series.js");
const { collectWeeklyFinancingEvents } = require("./weekly-financing-data-service.js");
const { buildWeeklyDigest } = require("./weekly-financing-digest-service.js");
const { renderWeeklyDigestMarkdown, renderWeeklyDigestHtml } = require("./weekly-financing-email-renderer.js");
const { buildWeeklyFinancingResearchPrompt } = require("./weekly-financing-research-service.js");
const { getWeeklyFinancingVariant } = require("./weekly-financing-variant-registry.js");
const { attachWeeklyInvestmentThemes } = require("./weekly-financing-investment-theme-step.js");
const {
  createWeeklyFinancingPriorReportService
} = require("./weekly-financing-prior-report-service.js");
const { applyResearchEntityIsolation } = require("./weekly-financing-research-isolation-step.js");
const {
  buildFailedManifest,
  buildTopicClassificationSummary,
  classifyReportEvents,
  projectManifestMetadata,
  topicForVariant
} = require("./weekly-financing-topic-classification.js");
const {
  digestPaths,
  emailStateFromResult,
  firstHardFailure,
  hasHardFailure,
  normalizeReportVariant,
  parseNow,
  regionForVariant,
  researchStateFromResult,
  resolveWindow,
  writeDigest
} = require("./weekly-financing-service-utils.js");

function createWeeklyDigestGenerator({
  aiEventClassificationService,
  appendAuditEvent,
  dataDir,
  emailDeliveryService,
  financingInvestmentThemeService,
  financingReportChartPlanService,
  financingReportClassificationService,
  industryResearchSnapshotService,
  now,
  postgresWikiStore,
  readWeeklyFinancingInput,
  runResearch,
  storage,
  structuredJsonModelService,
  weeklyFinancingPriorReportService = null
}) {
  if (typeof industryResearchSnapshotService?.buildSnapshot !== "function") {
    throw new TypeError("weekly financing industry research snapshot service required");
  }
  const reportClassifier = financingReportClassificationService || createFinancingReportClassificationService({
    postgresWikiStore,
    structuredJsonModelService,
    appendAuditEvent,
    now
  });
  const investmentThemeService = financingInvestmentThemeService || createFinancingInvestmentThemeService({
    structuredJsonModelService,
    appendAuditEvent,
    now
  });
  const reportChartPlanService = financingReportChartPlanService || createFinancingReportChartPlanService({
    structuredJsonModelService,
    appendAuditEvent,
    now
  });
  const priorReportService = weeklyFinancingPriorReportService || createWeeklyFinancingPriorReportService({
    storage,
    dataDir
  });

  return async function generateDigest(options = {}) {
    const window = resolveWindow(options);
    const variant = normalizeReportVariant(options.variant || options.reportVariant || options.region);
    const outputDir = storage.resolve(
      options.outputDir || storage.join(dataDir, `${variant}_${window.fromDate}_${window.toDate}`)
    );
    const variantDefinition = getWeeklyFinancingVariant(variant);
    const region = options.region || regionForVariant(variant);
    const input = await readWeeklyFinancingInput(options);
    const collectedEvents = collectWeeklyFinancingEvents(input, {
      from: window.fromDate,
      to: window.toDate,
      region,
      variant,
      minCompanies: Number(options.minCompanies || options.minEvents || 10) || 10,
      includePublishedUsCompanyRecords: variantDefinition.includePublishedUsCompanyRecords || Boolean(options.includePublishedUsCompanyRecords),
      includeBackfill: shouldIncludeBackfill(options),
      deferTopicClassification: variant === "healthcare"
    });
    const reportTopic = topicForVariant(variant);
    const topicResult = reportTopic
      ? await classifyReportEvents({
          classifier: reportClassifier,
          legacyAiClassifier: aiEventClassificationService,
          events: collectedEvents,
          topic: reportTopic,
          reportKind: "weekly",
          from: window.fromDate,
          to: window.toDate,
          context: options.context || {}
        })
      : null;
    const events = topicResult?.ok ? topicResult.events : (reportTopic ? [] : collectedEvents);
    const financingGrowth = await buildWeeklyGrowthSeries({
      input,
      variant,
      variantDefinition,
      region,
      reportTopic,
      reportClassifier,
      window,
      context: options.context || {}
    });
    const maxCompanies = Number(options.maxCompanies || 0);
    let selectedEvents = maxCompanies > 0 ? events.slice(0, maxCompanies) : events;
    const priorContextResult = await priorReportService.loadPriorContext({
      variant,
      from: window.fromDate,
      outputDir
    });
    const priorWeekContext = priorContextResult.context || {
      available: false,
      themes: [],
      reportExcerpt: "",
      warning: priorContextResult.error || "上一期周报不可用"
    };
    let digest = {
      ...buildWeeklyDigest(selectedEvents, {
        from: window.fromDate,
        to: window.toDate,
        variant,
        region,
        keyCompanies: Number(options.keyCompanies || 10) || 10,
        now: parseNow(now())
      }),
      financingGrowth,
      priorWeekContext,
      ...(reportTopic ? {
        topicClassification: buildTopicClassificationSummary(topicResult, collectedEvents),
        classificationManifest: projectManifestMetadata(topicResult?.manifest)
      } : {})
    };
    digest = await attachWeeklyInvestmentThemes({
      digest,
      events: selectedEvents,
      investmentThemeService,
      variant,
      from: window.fromDate,
      to: window.toDate,
      context: options.context || {}
    });
    digest = {
      ...digest,
      industryResearch: industryResearchSnapshotService.buildSnapshot({
        reportKind: "weekly",
        variant,
        from: window.fromDate,
        to: window.toDate,
        events: selectedEvents,
        financingGrowth: digest.financingGrowth,
        investmentThemes: digest.investmentThemes,
        priorTheses: priorWeekContext.themes || [],
        taxonomyVersion: resolveTaxonomyVersion(topicResult?.manifest),
        inputRevision: topicResult?.manifest?.revision || "",
        generatedAt: digest.generatedAt
      })
    };
    const chartPlanResult = await reportChartPlanService.planCharts({
      events: selectedEvents,
      reportKind: "weekly",
      variant,
      from: window.fromDate,
      to: window.toDate
    }, options.context || {});
    digest = { ...digest, reportCharts: chartPlanResult.plan };
    let emailMarkdown = renderWeeklyDigestMarkdown(digest);
    let emailHtml = renderWeeklyDigestHtml(digest);
    const researchPrompt = buildWeeklyFinancingResearchPrompt(digest);
    const paths = digestPaths(outputDir, storage);
    let researchState = { status: options.runResearch ? "running" : "draft" };
    let emailState = { subject: digest.subject, status: (options.sendEmail || options.sendTest) ? "pending" : "draft" };

    await storage.ensureDir(outputDir);
    await storage.writeJson(paths.events, selectedEvents);
    await storage.writeJson(paths.investmentThemes, digest.investmentThemes);
    await storage.writeJson(paths.industryResearchSnapshot, digest.industryResearch);
    if (reportTopic) {
      await storage.writeJson(paths.topicClassifications, topicResult?.annotatedEvents || collectedEvents);
      await storage.writeJson(paths.reportManifest, topicResult?.manifest || buildFailedManifest({
        topic: reportTopic,
        reportKind: "weekly",
        from: window.fromDate,
        to: window.toDate,
        error: topicResult?.error
      }));
    }
    await storage.writeText(paths.emailMarkdown, emailMarkdown);
    await storage.writeText(paths.emailHtml, emailHtml);
    await storage.writeText(paths.researchPrompt, researchPrompt);
    let emailAssets = await emailDeliveryService.writeDigestEmailAssets({ digest, markdown: emailMarkdown, paths });
    await writeDigest(paths.digest, digest, emailState, researchState, storage);

    let researchResult = null;
    if (options.runResearch) {
      researchResult = await runResearch({
        digest,
        prompt: researchPrompt,
        outputDir,
        forceResearch: Boolean(options.forceResearch),
        researchRunKey: options.researchRunKey || "",
        context: options.context || {}
      });
      ({ digest, selectedEvents, emailMarkdown, emailHtml, emailAssets } = await applyResearchEntityIsolation({
        digest, selectedEvents, researchResult, storage, paths, emailDeliveryService, emailAssets
      }));
      researchState = researchStateFromResult(researchResult, outputDir, storage);
      await writeDigest(paths.digest, digest, emailState, researchState, storage);
    }

    let emailResult = null;
    if (options.sendEmail || options.sendTest) {
      const researchReport = researchResult?.ok ? await storage.readText(paths.researchReport, "") : "";
      if (String(researchReport || "").trim()) await emailDeliveryService.ensureDigestPdf({ digest, markdown: researchReport, paths, force: true });
      emailResult = await emailDeliveryService.sendDigestEmail({
        digest,
        markdown: emailAssets.emailSummaryMarkdown,
        html: emailAssets.emailSummaryHtml,
        outputDir,
        test: Boolean(options.sendTest)
      });
      emailState = emailStateFromResult(emailResult, digest, Boolean(options.sendTest));
      await writeDigest(paths.digest, digest, emailState, researchState, storage);
    }

    await appendAuditEvent?.("weekly_financing.digest.generated", {
      actor: "weekly-financing",
      from: digest.from,
      to: digest.to,
      events: selectedEvents.length,
      variant,
      topicClassificationWarnings: digest.topicClassification?.warnings || [],
      investmentThemeWarnings: digest.investmentThemes?.warnings || [],
      financingGrowthWarnings: digest.financingGrowth?.warnings || [],
      reportChartWarnings: digest.reportCharts?.warnings || [],
      outputDir,
      researchStatus: researchState.status,
      emailStatus: emailState.status
    });

    const ok = !hasHardFailure(researchResult, emailResult);
    return resultFromBoolean(ok, {
      digestId: digest.id,
      outputDir,
      events: selectedEvents.length,
      cnEvents: selectedEvents.filter((event) => event.region === "CN").length,
      overseasEvents: selectedEvents.filter((event) => event.region === "OVERSEAS").length,
      digest,
      email: emailState,
      research: researchState,
      paths,
      researchResult,
      emailResult
    }, firstHardFailure(researchResult, emailResult)?.error || "Weekly financing digest failed");
  };
}

function resolveTaxonomyVersion(manifest = null) {
  const assessments = Array.isArray(manifest?.assessments) ? manifest.assessments : [];
  return String(assessments.find((item) => item?.taxonomyVersion)?.taxonomyVersion || "unversioned");
}

async function buildWeeklyGrowthSeries({
  input,
  variant,
  variantDefinition,
  region,
  reportTopic,
  reportClassifier,
  window,
  context
}) {
  const growthWindow = resolveFinancingGrowthWindow({
    period: "weekly",
    from: window.fromDate,
    to: window.toDate
  });
  const collected = collectWeeklyFinancingEvents(input, {
    from: growthWindow.from,
    to: growthWindow.to,
    region,
    variant,
    minCompanies: 0,
    includeBackfill: false,
    includePublishedUsCompanyRecords: Boolean(variantDefinition.includePublishedUsCompanyRecords),
    deferTopicClassification: variant === "healthcare"
  });
  let events = collected;
  let warning = "";
  if (reportTopic) {
    const classified = await classifyReportEvents({
      classifier: reportClassifier,
      events: collected,
      topic: reportTopic,
      reportKind: "weekly_growth",
      from: growthWindow.from,
      to: growthWindow.to,
      context
    });
    if (!classified?.ok) {
      events = [];
      warning = classified?.error || "历史样本主题分类失败，增长图表暂不可用。";
    } else {
      events = classified.events;
    }
  }
  const growth = buildFinancingGrowthSeries(events, {
    period: "weekly",
    from: window.fromDate,
    to: window.toDate
  });
  if (!warning) return growth;
  return {
    ...growth,
    unavailable: true,
    charts: [],
    warnings: [warning, ...(growth.warnings || [])]
  };
}

function shouldIncludeBackfill(options = {}) {
  if (options.includeBackfill !== undefined) return options.includeBackfill !== false;
  return options.includeManualBackfill !== false;
}

module.exports = { createWeeklyDigestGenerator };
