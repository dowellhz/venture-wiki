import path from "node:path";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";

import { buildSummary, linkReportCompanies } from "./monthly-financing-report-io.mjs";
import {
  buildReportRevisionInput,
  resolveReportWindow,
  writePipelineSummary
} from "./monthly-financing-report-output.mjs";
import { createMonthlyFinancingReportStages } from "./monthly-financing-report-stage-service.mjs";

const require = createRequire(import.meta.url);
const { normalizeDateWindow } = require("../weekly-financing/weekly-financing-data-service.js");
const {
  getMonthlyFinancingTrendVariant,
  normalizeMonthlyFinancingTrendVariant
} = require("./monthly-financing-trend-variant-registry.js");
const {
  createMonthlyFinancingResearchAuditService
} = require("./monthly-financing-research-audit-service.js");
const {
  buildMonthlyFinancingReportDraft,
  buildMonthlyFinancingReportEntry
} = require("./monthly-financing-report-record-builder.js");
const { createMonthlyFinancingReportPipeline } = require("./monthly-financing-report-pipeline.js");
const {
  MONTHLY_FINANCING_REPORT_PIPELINE_DEFINITION
} = require("./monthly-financing-report-pipeline-definition.js");
const { createMonthlyFinancingReportInputReader } = require("./monthly-financing-report-input-reader.js");
const {
  createMonthlyFinancingReportPersistenceService
} = require("./monthly-financing-report-persistence-service.js");
const { buildPipelineInputRevision } = require("../shared/pipeline-stage-checkpoint-service.js");
const { parseFinancingAmountCny } = require("../weekly-financing/currency-parser.js");
const {
  createIndustryResearchSnapshotService
} = require("../financing-analysis/public.js");

export function createMonthlyFinancingReportRunner({
  rootDir,
  store,
  appendAuditEvent,
  structuredJsonModelService,
  openDeepResearchClient,
  getModelConfig,
  durableDeliveryEnabled = "0"
} = {}) {
  assertDependencies({
    rootDir,
    store,
    appendAuditEvent,
    structuredJsonModelService,
    openDeepResearchClient,
    getModelConfig
  });
  const inputReader = createMonthlyFinancingReportInputReader({ repository: store });
  const reportPersistenceService = createMonthlyFinancingReportPersistenceService({
    store,
    linkReportCompanies,
    buildSummary,
    buildEntry: buildMonthlyFinancingReportEntry,
    buildDraft: buildMonthlyFinancingReportDraft,
    repoRoot: rootDir
  });
  const monthlyResearchAuditService = createMonthlyFinancingResearchAuditService({
    structuredJsonModelService,
    appendAuditEvent
  });
  const industryResearchSnapshotService = createIndustryResearchSnapshotService({
    normalizeAmount: parseFinancingAmountCny
  });

  async function run(args = {}, { signal = null, write = () => {} } = {}) {
    const variant = normalizeMonthlyFinancingTrendVariant(
      args.variant || args.reportVariant || args["report-variant"]
    );
    const variantConfig = getMonthlyFinancingTrendVariant(variant);
    const window = resolveReportWindow(args, normalizeDateWindow);
    const id = String(args.id || `${variantConfig.idPrefix}_${window.fromDate}_${window.toDate}`).trim();
    const outputDir = path.resolve(rootDir, args.outputDir || args["output-dir"]
      || path.join("data", "financing-trends", `${variantConfig.outputPrefix}-${window.fromDate}_${window.toDate}`));
    const shouldRunResearch = Boolean(args.runResearch || args["run-research"]);
    const shouldPublish = Boolean(args.publish);
    const initialInput = await inputReader.readInput();
    await mkdir(outputDir, { recursive: true });
    const inputRevision = buildPipelineInputRevision(buildReportRevisionInput({
      input: initialInput, id, variant, window, shouldRunResearch, shouldPublish
    }));
    const modelRevision = configuredModelRevision(getModelConfig());
    const taskId = `monthly_financing:${id}:${inputRevision.slice(0, 20)}`;
    const steps = createMonthlyFinancingReportStages({
      args,
      appendAuditEvent,
      id,
      initialInput,
      inputRevision,
      industryResearchSnapshotService,
      modelRevision,
      monthlyResearchAuditService,
      openDeepResearchClient,
      outputDir,
      reportPersistenceService,
      shouldPublish,
      shouldRunResearch,
      signal,
      store,
      structuredJsonModelService,
      variant,
      variantConfig,
      window,
      durableDeliveryEnabled: readValue(durableDeliveryEnabled)
    });
    const pipelineResult = await createMonthlyFinancingReportPipeline({
      checkpointStore: store,
      taskId,
      inputRevision,
      modelRevision,
      definition: MONTHLY_FINANCING_REPORT_PIPELINE_DEFINITION,
      budget: {
        maxDurationMs: Number(args.maxDurationMs || args["max-duration-ms"] || 45 * 60 * 1000),
        maxStageAttempts: Number(args.maxStageAttempts || args["max-stage-attempts"] || 2)
      },
      signal,
      steps
    }).run();
    if (!pipelineResult.ok) throw pipelineFailure(pipelineResult);
    return presentResult({ id, variant, outputDir, taskId, pipelineResult, write });
  }

  return Object.freeze({ run });
}

function presentResult({ id, variant, outputDir, taskId, pipelineResult, write }) {
  const finalArtifacts = pipelineResult.artifacts;
  const digest = finalArtifacts.charts.digest;
  const researchResult = finalArtifacts.render.researchResult;
  const published = finalArtifacts.publish.published;
  const draft = finalArtifacts.persist.draft;
  writePipelineSummary({ write, variant, outputDir, digest, researchResult, published, draft });
  return {
    ok: true, id, variant, outputDir, digest, researchResult, draft, published, taskId,
    checkpoint: pipelineResult.checkpoint
  };
}

function pipelineFailure(result) {
  const error = new Error(result.error || "Monthly financing report failed");
  error.code = result.code || "pipeline_failed";
  if (error.code === "cancelled") error.name = "AbortError";
  error.checkpoint = result.checkpoint || null;
  return error;
}

function configuredModelRevision(config = {}) {
  return [config.provider || config.providerId, config.model].filter(Boolean).join(":") || "unconfigured";
}

function readValue(value) {
  return typeof value === "function" ? value() : value;
}

function assertDependencies(deps) {
  if (!String(deps.rootDir || "").trim()) throw new TypeError("monthly financing rootDir required");
  for (const key of [
    "store",
    "structuredJsonModelService",
    "openDeepResearchClient"
  ]) {
    if (!deps[key]) throw new TypeError(`monthly financing runner dependency required: ${key}`);
  }
  for (const key of ["appendAuditEvent", "getModelConfig"]) {
    if (typeof deps[key] !== "function") throw new TypeError(`monthly financing runner dependency required: ${key}`);
  }
}
