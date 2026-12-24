"use strict";

const { createHash } = require("node:crypto");
const { Result } = require("../shared/result.js");
const { stableSerialize } = require("../shared/derived-artifact-model.js");

const REVIEW_PLAN_KIND = "company_funding_participant_review_plan";
const REVIEW_PLAN_VERSION = 1;
const DEFAULT_MAX_AGE_MS = 30 * 60 * 1000;

function createCompanyFundingParticipantReviewPlan({
  entry = {},
  events = [],
  pages = [],
  reviews = [],
  deploymentCommit = "",
  createdAt = new Date().toISOString()
} = {}) {
  const validation = validateReviewCoverage(events, reviews);
  if (!validation.ok) return validation;
  if (!isExactCommit(deploymentCommit)) {
    return Result.fail("融资参与方复核计划必须绑定精确生产提交");
  }
  const plan = {
    kind: REVIEW_PLAN_KIND,
    version: REVIEW_PLAN_VERSION,
    entryId: String(entry.id || ""),
    companyName: String(entry.title || ""),
    deploymentCommit,
    createdAt,
    inputRevision: buildFundingParticipantReviewInputRevision({ entry, events, pages }),
    reviews
  };
  return Result.ok({
    plan: {
      ...plan,
      planRevision: hashValue(plan)
    }
  });
}

function validateCompanyFundingParticipantReviewPlan({
  plan = {},
  entry = {},
  events = [],
  pages = [],
  deploymentCommit = "",
  now = Date.now(),
  maxAgeMs = DEFAULT_MAX_AGE_MS
} = {}) {
  if (plan?.kind !== REVIEW_PLAN_KIND || plan?.version !== REVIEW_PLAN_VERSION) {
    return Result.fail("融资参与方复核计划格式无效");
  }
  const unsigned = { ...plan };
  delete unsigned.planRevision;
  if (!plan.planRevision || hashValue(unsigned) !== plan.planRevision) {
    return Result.fail("融资参与方复核计划指纹不匹配");
  }
  if (!entry.id || plan.entryId !== entry.id) {
    return Result.fail("融资参与方复核计划与目标公司不匹配");
  }
  if (!isExactCommit(deploymentCommit) || plan.deploymentCommit !== deploymentCommit) {
    return Result.fail("融资参与方复核计划与当前生产提交不匹配");
  }
  const createdAtMs = Date.parse(plan.createdAt);
  if (!Number.isFinite(createdAtMs) || now - createdAtMs < 0 || now - createdAtMs > maxAgeMs) {
    return Result.fail("融资参与方复核计划已过期");
  }
  const inputRevision = buildFundingParticipantReviewInputRevision({ entry, events, pages });
  if (plan.inputRevision !== inputRevision) {
    return Result.fail("融资参与方复核输入已变化，请重新生成计划");
  }
  const coverage = validateReviewCoverage(events, plan.reviews);
  if (!coverage.ok) return coverage;
  return Result.ok({ reviews: plan.reviews, planRevision: plan.planRevision });
}

function buildFundingParticipantReviewInputRevision({ entry = {}, events = [], pages = [] } = {}) {
  return `company-funding-review:1:${hashValue({
    entryId: entry.id || "",
    events,
    pages: (pages || []).map((page) => ({
      url: page?.url || "",
      title: page?.title || "",
      text: page?.text || page?.rawText || page?.rawMarkdown || ""
    }))
  }).slice(0, 24)}`;
}

function validateReviewCoverage(events = [], reviews = []) {
  const eventIds = (events || []).map((event) => String(event?.id || "")).filter(Boolean);
  const reviewIds = (reviews || []).map((review) => String(review?.eventId || "")).filter(Boolean);
  if (eventIds.length !== (events || []).length || new Set(eventIds).size !== eventIds.length) {
    return Result.fail("融资事件缺少稳定标识，无法生成复核计划");
  }
  if (reviewIds.length !== eventIds.length || new Set(reviewIds).size !== reviewIds.length) {
    return Result.fail("融资参与方复核计划未逐条覆盖事件");
  }
  const expected = new Set(eventIds);
  if (reviewIds.some((id) => !expected.has(id))) {
    return Result.fail("融资参与方复核计划包含未知事件");
  }
  if ((reviews || []).some((review) => (
    review?.decision === "unresolved"
    || !["accept", "repair", "reject"].includes(review?.decision)
  ))) {
    return Result.fail("融资参与方复核计划仍有未解决事件");
  }
  return Result.ok();
}

function hashValue(value) {
  return createHash("sha256").update(stableSerialize(value)).digest("hex");
}

function isExactCommit(value = "") {
  return /^[a-f0-9]{40}$/i.test(String(value || ""));
}

module.exports = {
  DEFAULT_MAX_AGE_MS,
  REVIEW_PLAN_KIND,
  REVIEW_PLAN_VERSION,
  buildFundingParticipantReviewInputRevision,
  createCompanyFundingParticipantReviewPlan,
  validateCompanyFundingParticipantReviewPlan
};
