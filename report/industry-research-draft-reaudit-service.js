"use strict";

const { createHash } = require("node:crypto");
const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { extractUrlsFromText } = require("./industry-research-report-utils.js");
const {
  hasRepairableIndustryResearchFactFindings,
  hasRetryableIndustryResearchRepairFailure
} = require("./industry-research-draft-repair-service.js");
const {
  createIndustryResearchDraftReauditRunner,
  emptyIndustryResearchDraftReview,
  isRetryableIndustryResearchAuditReason,
  isSupportedIndustryDraft
} = require("./industry-research-draft-reaudit-runner.js");
const { INDUSTRY_RESEARCH_DRAFT_REAUDIT_JOB_TYPE } = require("../core/contracts/ingest-worker-job-types.js");

function createIndustryResearchDraftReauditService({
  store,
  researchSourceService,
  repairService,
  publishPort,
  appendAuditEvent = async () => {},
  maxAttempts = 2,
  now = () => new Date().toISOString()
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const effectiveMaxAttempts = Math.max(1, Number(maxAttempts) || 2);
  const {
    hydrateDraftSources,
    persistReview,
    preserveDraft
  } = createIndustryResearchDraftReauditSupport({
    audit,
    effectiveMaxAttempts,
    now,
    researchSourceService,
    store
  });
  const runJob = createIndustryResearchDraftReauditRunner({
    audit,
    effectiveMaxAttempts,
    publishPort,
    hydrateDraftSources,
    persistReview,
    preserveDraft,
    repairService,
    store
  });

  async function enqueueForDraft({
    draft = {},
    actor = "行业研究草稿自动复审"
  } = {}, enqueuePersistedJob) {
    if (!isIndustryResearchDraftReauditCandidate(draft, { maxAttempts: effectiveMaxAttempts })) {
      return Result.ok({ status: "skipped", reason: "draft_not_eligible", draftId: draft.id || "" });
    }
    if (typeof enqueuePersistedJob !== "function") {
      return Result.fail("行业研究草稿复审队列不可用");
    }
    const attempt = readReauditAttempts(draft) + 1;
    const jobId = buildIndustryResearchDraftReauditJobId(draft.id, attempt);
    const queued = await enqueuePersistedJob(jobId, {
      type: INDUSTRY_RESEARCH_DRAFT_REAUDIT_JOB_TYPE,
      retryFailed: true,
      maxFailedRetries: 2,
      payload: {
        draftId: draft.id,
        title: draft.title || "",
        attempt,
        actor
      }
    });
    if (queued?.ok === false) return Result.fail(queued.error || "行业研究草稿复审入队失败");
    await audit.record("industry.research.draft_reaudit.enqueued", {
      actor,
      draftId: draft.id,
      title: draft.title || "",
      attempt,
      jobId,
      duplicate: Boolean(queued?.duplicate)
    }).catch(() => {});
    return Result.ok({ ...queued, jobId, attempt, status: queued?.status || "queued" });
  }

  return { enqueueForDraft, runJob };
}

function createIndustryResearchDraftReauditSupport({
  audit,
  effectiveMaxAttempts,
  now,
  researchSourceService,
  store
}) {
  async function hydrateDraftSources(draft, report, sources, context) {
    if (!researchSourceService?.hydrateResearchSources) {
      return Result.fail("行业研究来源复审服务未配置");
    }
    const urls = extractUrlsFromText(report);
    return researchSourceService.hydrateResearchSources(urls, {
      title: draft.title || "",
      researchTemplate: draft.researchTemplate || draft.researchPlan?.template || "",
      planning: draft.researchPlan?.planning || null,
      report,
      verifiedPages: (Array.isArray(sources) ? sources : [])
        .flatMap((source) => Array.isArray(source?.publicPages) ? source.publicPages : [])
    }, context);
  }

  async function preserveDraft({
    draft,
    sources,
    attempt,
    decision,
    quality,
    review,
    retryable,
    error = "",
    actor
  }) {
    await persistReview({
      draft,
      sources,
      attempt,
      decision,
      quality,
      review,
      status: retryable ? "retryable" : "human_review",
      retryable,
      error
    });
    await audit.record("industry.research.draft_reaudit.preserved", {
      actor: actor || "行业研究草稿自动复审",
      draftId: draft.id,
      title: draft.title || "",
      attempt,
      retryable,
      blockingReasons: decision.blockingReasons,
      warnings: decision.warnings
    }).catch(() => {});
    return Result.ok({
      status: "draft_preserved",
      draftId: draft.id,
      attempt,
      retryable,
      blockingReasons: decision.blockingReasons,
      warnings: decision.warnings
    });
  }

  async function persistReview({
    draft,
    sources,
    attempt,
    decision,
    quality,
    review,
    status,
    retryable,
    error = ""
  }) {
    const researchPlan = {
      ...(draft.researchPlan || {}),
      sourceCount: review.pages?.length || 0,
      sourceFetchAttempts: review.attempts || [],
      sourceFetchFailures: review.failures || [],
      sourceRelevanceReviews: review.relevanceReviews || [],
      sectionCoverage: review.sectionCoverage || { total: 0, covered: 0, sections: [] },
      factFindings: review.factFindings || [],
      reportIntegrity: review.reportIntegrity || emptyIndustryResearchDraftReview(draft.companyIntro).reportIntegrity,
      quality,
      qualityProfile: decision.autoPublishEligible ? "industry_publish" : "layout_repair",
      autoPublishEligible: Boolean(decision.autoPublishEligible),
      blockingReasons: decision.blockingReasons || [],
      warnings: decision.warnings || [],
      reaudit: {
        attempts: attempt,
        maxAttempts: effectiveMaxAttempts,
        status,
        retryable: Boolean(retryable),
        reviewedAt: now(),
        error: String(error || "")
      }
    };
    const primarySource = Array.isArray(sources) ? sources[0] : null;
    const persisted = await store.commitIngestResultState({
      source: primarySource ? {
        ...primarySource,
        publicPages: review.pages || [],
        parsedText: draft.companyIntro || primarySource.parsedText || "",
        researchPlan,
        verified: decision.autoPublishEligible
          ? "行业研究来源与正文完整性复审通过"
          : "行业研究复审后保留草稿"
      } : null,
      draft: { ...draft, status: decision.autoPublishEligible ? "ready" : "blocked", researchPlan }
    });
    if (persisted?.ok === false) throw new Error(persisted.error || "行业研究草稿复审结果持久化失败");
    return persisted;
  }

  return { hydrateDraftSources, persistReview, preserveDraft };
}

function isIndustryResearchDraftReauditCandidate(draft = {}, { maxAttempts = 2 } = {}) {
  if (!isSupportedIndustryDraft(draft)) return false;
  const attempts = readReauditAttempts(draft);
  if (attempts >= Math.max(1, Number(maxAttempts) || 2)) return false;
  if (draft.researchPlan?.reaudit?.retryable === true) return true;
  if (hasRetryableIndustryResearchRepairFailure(draft)) return true;
  if (hasRepairableIndustryResearchFactFindings(draft)) return true;
  if (draft.researchPlan?.autoPublishEligible !== false) return false;
  return (draft.researchPlan?.blockingReasons || []).some(isRetryableIndustryResearchAuditReason);
}

function readReauditAttempts(draft = {}) {
  return Math.max(0, Number(draft.researchPlan?.reaudit?.attempts) || 0);
}

function buildIndustryResearchDraftReauditJobId(draftId = "", attempt = 1) {
  const digest = createHash("sha256")
    .update(`${String(draftId || "")}|${Math.max(1, Number(attempt) || 1)}`)
    .digest("hex")
    .slice(0, 24);
  return `job_industry_research_draft_reaudit_${digest}`;
}

module.exports = {
  INDUSTRY_RESEARCH_DRAFT_REAUDIT_JOB_TYPE,
  buildIndustryResearchDraftReauditJobId,
  createIndustryResearchDraftReauditService,
  isIndustryResearchDraftReauditCandidate,
  isRetryableIndustryResearchAuditReason
};
