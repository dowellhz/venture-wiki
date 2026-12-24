"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");

const RECOMMENDATION_SUBJECT_TYPES = Object.freeze({
  company_similarity: "wiki_entry",
  us_company_similarity: "us_company",
  company_related_research: "wiki_entry",
  report_further_reading: "wiki_entry",
  funding_brief_related: "wiki_entry"
});

const RECOMMENDATION_ENTRY_TYPES = Object.freeze({
  company_similarity: "公司",
  company_related_research: "公司",
  report_further_reading: "行业",
  funding_brief_related: "速递"
});

function createContentRecommendationCanaryService({
  recommendationService,
  readSubject,
  appendAuditEvent = async () => {}
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function run({
    execute = false,
    subjects = []
  } = {}) {
    const normalized = normalizeCanarySubjects(subjects);
    if (normalized.ok === false) return normalized;
    if (typeof readSubject !== "function") {
      return Result.fail("recommendation canary subject reader unavailable");
    }
    const identities = [];
    for (const subject of normalized.subjects) {
      const record = await readSubject(subject);
      const identity = validateCanarySubject(subject, record);
      if (identity.ok === false) return identity;
      identities.push(identity.subject);
    }
    if (!execute) {
      return Result.ok({
        dryRun: true,
        subjectCount: identities.length,
        subjects: identities
      });
    }
    if (!recommendationService?.enqueue) {
      return Result.fail("content recommendation service unavailable");
    }
    const summary = {
      dryRun: false,
      subjectCount: identities.length,
      queued: 0,
      failures: [],
      subjects: identities
    };
    for (const subject of identities) {
      try {
        const result = await recommendationService.enqueue({
          recommendationType: subject.recommendationType,
          subjectRefType: subject.subjectRefType,
          subjectRefId: subject.subjectRefId,
          reason: "production_canary",
          actor: "内容推荐灰度"
        });
        if (result?.ok === false) throw new Error(result.error || "queue failed");
        summary.queued += 1;
      } catch (error) {
        summary.failures.push({
          ...subject,
          error: error?.message || String(error)
        });
      }
    }
    await audit.record("content.recommendation.canary_queued", {
      actor: "内容推荐灰度",
      subjectCount: summary.subjectCount,
      queued: summary.queued,
      failureCount: summary.failures.length
    }).catch(() => {});
    if (summary.failures.length) {
      return Result.fail("one or more recommendation canary tasks failed to queue", summary);
    }
    return Result.ok(summary);
  }

  return { run };
}

function validateCanarySubject(subject = {}, record = null) {
  if (!record) {
    return Result.fail(`recommendation canary subject not found: ${subject.subjectRefId}`);
  }
  const expectedEntryType = RECOMMENDATION_ENTRY_TYPES[subject.recommendationType] || "";
  if (expectedEntryType && String(record.type || "").trim() !== expectedEntryType) {
    return Result.fail(
      `${subject.recommendationType} requires a published ${expectedEntryType} entry`
    );
  }
  const status = String(record.status || "").trim();
  const published = subject.subjectRefType === "us_company"
    ? ["已发布", "published", "active"].includes(status)
    : status === "已发布";
  if (!published) {
    return Result.fail(`recommendation canary subject is not published: ${subject.subjectRefId}`);
  }
  return Result.ok({
    subject: {
      ...subject,
      title: String(record.title || record.companyName || record.name || "").trim(),
      contentRevision: String(record.contentHash || record.updatedAt || "").trim()
    }
  });
}

function normalizeCanarySubjects(subjects = []) {
  const normalized = [];
  const seen = new Set();
  for (const subject of Array.isArray(subjects) ? subjects : []) {
    const recommendationType = String(subject?.recommendationType || "").trim();
    const subjectRefType = String(subject?.subjectRefType || "").trim();
    const subjectRefId = String(subject?.subjectRefId || "").trim();
    const expectedRefType = RECOMMENDATION_SUBJECT_TYPES[recommendationType];
    if (!expectedRefType) {
      return Result.fail(`unsupported recommendation type: ${recommendationType || "missing"}`);
    }
    if (subjectRefType !== expectedRefType) {
      return Result.fail(
        `${recommendationType} requires subject ref type ${expectedRefType}`
      );
    }
    if (!subjectRefId) return Result.fail("recommendation canary subject ID is required");
    const key = `${recommendationType}:${subjectRefType}:${subjectRefId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push({ recommendationType, subjectRefType, subjectRefId });
  }
  if (!normalized.length) {
    return Result.fail("at least one explicit --subject is required");
  }
  if (normalized.length > 10) {
    return Result.fail("recommendation canary accepts at most 10 subjects");
  }
  return Result.ok({ subjects: normalized });
}

module.exports = {
  RECOMMENDATION_ENTRY_TYPES,
  RECOMMENDATION_SUBJECT_TYPES,
  createContentRecommendationCanaryService,
  normalizeCanarySubjects,
  validateCanarySubject
};
