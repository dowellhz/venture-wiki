"use strict";

const { createHash } = require("node:crypto");
const { Result } = require("../shared/result.js");
const {
  normalizeReportVariant,
  resolveWindow
} = require("./weekly-financing-service-utils.js");

const WEEKLY_FINANCING_GENERATE_JOB_TYPE = "weekly-financing-generate";
const WEEKLY_FINANCING_RESEARCH_JOB_TYPE = "weekly-financing-research";
const JOB_TYPES = Object.freeze([
  WEEKLY_FINANCING_GENERATE_JOB_TYPE,
  WEEKLY_FINANCING_RESEARCH_JOB_TYPE
]);

function prepareWeeklyFinancingJob(action, options = {}, { now = () => new Date() } = {}) {
  const type = jobTypeForAction(action);
  if (!type) return Result.fail(`Unsupported weekly financing job action: ${action}`);
  const requestedId = options.operationId || options.jobId;
  const explicitId = normalizeExplicitJobId(requestedId);
  if (requestedId && !explicitId) {
    return Result.fail("operationId 仅允许 1-160 位字母、数字、点、下划线、冒号或连字符");
  }
  const window = resolveWindow({ ...options, now: options.now || now() });
  const variant = normalizeReportVariant(options.variant || options.reportVariant || options.region);
  const payload = sanitizeJobPayload({
    ...options,
    from: window.fromDate,
    to: window.toDate,
    variant,
    runResearch: type === WEEKLY_FINANCING_RESEARCH_JOB_TYPE
  });
  const digest = createHash("sha256")
    .update(stableJson(payload))
    .digest("hex")
    .slice(0, 20);
  return Result.ok({
    jobId: explicitId || `job_weekly_financing_${action}_${variant}_${window.fromDate}_${window.toDate}_${digest}`,
    type,
    payload,
    retryFailed: options.retryFailed === true,
    maxFailedRetries: Math.max(1, Math.min(3, Number(options.maxFailedRetries) || 1))
  });
}

function createWeeklyFinancingJobRunner({ weeklyFinancingService } = {}) {
  if (typeof weeklyFinancingService?.generateDigest !== "function"
    || typeof weeklyFinancingService?.runResearchForDigest !== "function") {
    throw new TypeError("Weekly financing generation service unavailable");
  }
  return function createRunner(job = {}) {
    if (!JOB_TYPES.includes(String(job.type || ""))) return null;
    return async (context = {}) => {
      const research = job.type === WEEKLY_FINANCING_RESEARCH_JOB_TYPE;
      context.reportProgress?.({
        stage: research ? "weekly-financing-research" : "weekly-financing-generate",
        stageIndex: 1,
        status: "running",
        message: research ? "正在生成并研究周融资报告。" : "正在生成周融资报告。"
      });
      const options = {
        ...(job.payload || {}),
        runResearch: research,
        context
      };
      const result = research
        ? await weeklyFinancingService.runResearchForDigest(options)
        : await weeklyFinancingService.generateDigest(options);
      await context.checkpoint?.({
        weeklyFinancing: {
          action: research ? "research" : "generate",
          digestId: result?.digestId || "",
          outputDir: result?.outputDir || "",
          status: result?.ok === false ? "failed" : "completed",
          updatedAt: new Date().toISOString()
        }
      });
      context.reportProgress?.({
        stage: "weekly-financing-complete",
        stageIndex: 2,
        status: result?.ok === false ? "failed" : "completed",
        message: result?.ok === false ? "周融资报告任务未通过。" : "周融资报告任务已完成。"
      });
      if (result?.ok === false) throw new Error(result.error || "周融资报告任务未通过");
      return result;
    };
  };
}

function jobTypeForAction(action) {
  if (action === "generate") return WEEKLY_FINANCING_GENERATE_JOB_TYPE;
  if (action === "research") return WEEKLY_FINANCING_RESEARCH_JOB_TYPE;
  return "";
}

function sanitizeJobPayload(options = {}) {
  const payload = { ...options };
  for (const key of [
    "background",
    "jobId",
    "maxFailedRetries",
    "now",
    "operationId",
    "retryFailed"
  ]) delete payload[key];
  return stableJsonValue(payload);
}

function normalizeExplicitJobId(value) {
  const clean = String(value || "").trim();
  if (!clean) return "";
  if (!/^[a-zA-Z0-9._:-]{1,160}$/.test(clean)) return "";
  return clean.startsWith("job_weekly_financing_") ? clean : `job_weekly_financing_${clean}`;
}

function stableJson(value) {
  return JSON.stringify(stableJsonValue(value));
}

function stableJsonValue(value) {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(stableJsonValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableJsonValue(value[key])]));
}

module.exports = {
  WEEKLY_FINANCING_GENERATE_JOB_TYPE,
  WEEKLY_FINANCING_RESEARCH_JOB_TYPE,
  createWeeklyFinancingJobRunner,
  prepareWeeklyFinancingJob
};
