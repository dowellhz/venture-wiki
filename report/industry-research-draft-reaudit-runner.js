"use strict";

const { Result } = require("../shared/result.js");
const {
  inspectIndustryReportQuality
} = require("./industry-research-report-utils.js");
const {
  industryResearchPublicationDecision,
  normalizedReportIntegrity
} = require("./industry-research-publication-policy.js");
const {
  hasRepairableIndustryResearchFactFindings,
  hasRetryableIndustryResearchRepairFailure,
  isRetryableIndustryResearchRepairError
} = require("./industry-research-draft-repair-service.js");

const EXCLUDED_RESEARCH_TEMPLATES = new Set(["paper_analysis", "prospectus_analysis"]);
const RETRYABLE_AUDIT_REASONS = [
  "审计服务不可用",
  "审计服务未配置",
  "完整性检查不可用",
  "模型未返回可执行的报告完整性判断",
  "完整性判断缺少可回溯原文"
];

function createIndustryResearchDraftReauditRunner({
  audit,
  effectiveMaxAttempts,
  publishPort,
  hydrateDraftSources,
  persistReview,
  preserveDraft,
  repairService,
  store
} = {}) {
  return async function runJob({ job = {}, context = {} } = {}) {
    const loaded = await loadReauditJob({ job, store, preserveDraft });
    if (loaded.terminal) return loaded.terminal;
    reportReauditProgress(loaded, context, effectiveMaxAttempts);
    const evaluated = await evaluateDraftForPublication({
      ...loaded,
      context,
      effectiveMaxAttempts,
      hydrateDraftSources,
      preserveDraft,
      repairService
    });
    if (evaluated.terminal) return evaluated.terminal;
    return publishReauditedDraft({
      ...evaluated,
      actor: loaded.actor,
      audit,
      effectiveMaxAttempts,
      publishPort,
      persistReview,
      store
    });
  };
}

async function loadReauditJob({ job, store, preserveDraft }) {
  const draftId = String(job.payload?.draftId || "").trim();
  if (!draftId) return { terminal: Result.fail("行业研究草稿复审任务缺少 draftId") };
  if (!store?.readDraftById || !store?.readSourcesByIds || !store?.commitIngestResultState) {
    return { terminal: Result.fail("行业研究草稿复审存储依赖不可用") };
  }
  const draft = await store.readDraftById(draftId);
  if (!draft) {
    return { terminal: Result.ok({ status: "skipped", reason: "draft_not_found", draftId }) };
  }
  if (!isSupportedIndustryDraft(draft)) {
    return { terminal: Result.ok({ status: "skipped", reason: "unsupported_draft", draftId }) };
  }
  const attempt = Math.max(1, Number(job.payload?.attempt) || 1);
  if (readReauditAttempts(draft) >= attempt) {
    return { terminal: Result.ok({ status: "skipped", reason: "stale_attempt", draftId, attempt }) };
  }
  const sources = await store.readSourcesByIds(draft.sourceIds || []);
  const report = String(draft.companyIntro || "").trim();
  const actor = job.payload?.actor;
  if (!report) {
    return {
      terminal: await preserveDraft({
        draft,
        sources,
        attempt,
        decision: {
          autoPublishEligible: false,
          blockingReasons: ["行业研究草稿正文为空"],
          warnings: []
        },
        quality: { ok: false, reason: "行业研究草稿正文为空" },
        review: emptyIndustryResearchDraftReview(report),
        retryable: false,
        actor
      })
    };
  }
  return { actor, attempt, draft, draftId, report, sources };
}

async function evaluateDraftForPublication({
  actor,
  attempt,
  context,
  draft,
  effectiveMaxAttempts,
  hydrateDraftSources,
  preserveDraft,
  repairService,
  report,
  sources
}) {
  let activeDraft = draft;
  let activeReport = report;
  const hydrated = await hydrateDraftSources(draft, report, sources, context);
  let review = hydrated.ok ? hydrated : {
    ...emptyIndustryResearchDraftReview(report),
    relevanceError: hydrated.error || "行业研究来源复审失败"
  };
  let evaluated = evaluatePublicationReadiness({ draft, report, review });
  const shouldRepair = hasRetryableIndustryResearchRepairFailure(draft)
    || (Boolean(repairService?.repairDraft)
      && hasRepairableIndustryResearchFactFindings(review.factFindings));
  if (!evaluated.decision.autoPublishEligible && shouldRepair) {
    const repaired = await repairDraft({ draft, report, review, context, repairService, evaluated });
    activeDraft = withRepairState(draft, repaired);
    if (!repaired.ok) {
      return {
        terminal: await preserveDraft({
          actor,
          attempt,
          decision: evaluated.decision,
          draft: activeDraft,
          error: repaired.error,
          quality: evaluated.quality,
          retryable: attempt < effectiveMaxAttempts
            && isRetryableIndustryResearchRepairError(repaired.error),
          review: { ...review, reportIntegrity: evaluated.reportIntegrity },
          sources
        })
      };
    }
    activeReport = repaired.report;
    activeDraft = { ...activeDraft, companyIntro: activeReport };
    review = repaired.review;
    evaluated = evaluatePublicationReadiness({ draft: activeDraft, report: activeReport, review });
  }
  if (!evaluated.decision.autoPublishEligible) {
    const retryable = attempt < effectiveMaxAttempts
      && evaluated.decision.blockingReasons.some(isRetryableIndustryResearchAuditReason);
    return {
      terminal: await preserveDraft({
        actor,
        attempt,
        decision: evaluated.decision,
        draft: activeDraft,
        quality: evaluated.quality,
        retryable,
        review: { ...review, reportIntegrity: evaluated.reportIntegrity },
        sources
      })
    };
  }
  return {
    activeDraft,
    attempt,
    decision: evaluated.decision,
    draft,
    draftId: draft.id,
    quality: evaluated.quality,
    reportIntegrity: evaluated.reportIntegrity,
    review,
    sources
  };
}

async function publishReauditedDraft({
  activeDraft,
  actor,
  attempt,
  audit,
  decision,
  draft,
  draftId,
  effectiveMaxAttempts,
  publishPort,
  persistReview,
  quality,
  reportIntegrity,
  review,
  sources,
  store
}) {
  await persistReview({
    draft: activeDraft,
    sources,
    attempt,
    decision,
    quality,
    review: { ...review, reportIntegrity },
    status: "approved_for_publish",
    retryable: false
  });
  const reviewer = actor || "行业研究草稿自动复审";
  const approval = await publishPort?.publishIndustryResearchDraft?.({
    draftId,
    reviewer
  });
  if (!approval?.ok || !approval.entryId) {
    return preservePublishFailure({
      approval,
      attempt,
      audit,
      decision,
      draft,
      draftId,
      effectiveMaxAttempts,
      persistReview,
      quality,
      reportIntegrity,
      review,
      reviewer,
      store
    });
  }
  await audit.record("industry.research.draft_reaudit.published", {
    actor: reviewer,
    draftId,
    entryId: approval.entryId,
    title: draft.title || "",
    attempt,
    sourceCount: review.pages?.length || 0
  }).catch(() => {});
  return Result.ok({
    status: "published",
    draftId,
    entryId: approval.entryId,
    attempt,
    sourceCount: review.pages?.length || 0
  });
}

async function preservePublishFailure({
  approval,
  attempt,
  audit,
  decision,
  draft,
  draftId,
  effectiveMaxAttempts,
  persistReview,
  quality,
  reportIntegrity,
  review,
  reviewer,
  store
}) {
  const error = approval?.error || "自动发布未返回条目 ID";
  const latestDraft = await store.readDraftById(draftId);
  if (latestDraft) {
    await persistReview({
      draft: latestDraft,
      sources: await store.readSourcesByIds(latestDraft.sourceIds || []),
      attempt,
      decision,
      quality,
      review: { ...review, reportIntegrity },
      status: "publish_failed",
      retryable: attempt < effectiveMaxAttempts,
      error
    });
  }
  await audit.record("industry.research.draft_reaudit.publish_failed", {
    actor: reviewer,
    draftId,
    title: draft.title || "",
    attempt,
    reason: error
  }).catch(() => {});
  return Result.ok({
    status: "draft_preserved",
    draftId,
    attempt,
    retryable: attempt < effectiveMaxAttempts,
    blockingReasons: [approval?.error || "行业研究草稿自动发布失败"]
  });
}

function evaluatePublicationReadiness({ draft, report, review }) {
  const quality = inspectIndustryReportQuality(
    report,
    draft.researchTemplate || draft.researchPlan?.template || ""
  );
  const reportIntegrity = normalizedReportIntegrity(review.reportIntegrity, report);
  const decision = industryResearchPublicationDecision({
    seedPages: [],
    publicPages: review.pages || [],
    quality,
    reportIntegrity,
    relevanceError: review.relevanceError || "",
    sectionCoverage: review.sectionCoverage,
    factFindings: review.factFindings || []
  });
  return { decision, quality, reportIntegrity };
}

async function repairDraft({ draft, report, review, context, repairService, evaluated }) {
  if (repairService?.repairDraft) {
    return repairService.repairDraft({
      draft,
      report,
      review,
      decision: evaluated.decision,
      context
    });
  }
  return Result.fail("Open Deep Research 修复服务不可用", {
    repair: { attempted: true, ok: false, error: "Open Deep Research 修复服务不可用" }
  });
}

function withRepairState(draft, repaired) {
  return {
    ...draft,
    researchPlan: {
      ...(draft.researchPlan || {}),
      repair: repaired.repair || draft.researchPlan?.repair
    }
  };
}

function reportReauditProgress(loaded, context, effectiveMaxAttempts) {
  context.reportProgress?.({
    stage: "industry-draft-reaudit",
    stageIndex: 1,
    message: `正在重新审计「${loaded.draft.title || loaded.draftId}」的来源和正文完整性。`,
    detail: `第 ${loaded.attempt}/${effectiveMaxAttempts} 次；复用现有正文 ${loaded.report.length} 字符`
  });
}

function isSupportedIndustryDraft(draft = {}) {
  if (!draft.id || draft.type !== "行业") return false;
  const template = String(draft.researchTemplate || draft.researchPlan?.template || "").trim();
  return !EXCLUDED_RESEARCH_TEMPLATES.has(template);
}

function isRetryableIndustryResearchAuditReason(reason = "") {
  const text = String(reason || "").trim();
  return RETRYABLE_AUDIT_REASONS.some((marker) => text.includes(marker));
}

function readReauditAttempts(draft = {}) {
  return Math.max(0, Number(draft.researchPlan?.reaudit?.attempts) || 0);
}

function emptyIndustryResearchDraftReview(report = "") {
  return {
    pages: [],
    rejectedPages: [],
    relevanceReviews: [],
    relevanceError: "",
    sectionCoverage: { total: 0, covered: 0, sections: [] },
    factFindings: [],
    attempts: [],
    failures: [],
    reportIntegrity: {
      available: false,
      skipped: !String(report || "").trim(),
      complete: false,
      blocking: Boolean(String(report || "").trim()),
      confidence: 0,
      findings: [],
      reason: "行业研究证据审计服务不可用"
    }
  };
}

module.exports = {
  createIndustryResearchDraftReauditRunner,
  emptyIndustryResearchDraftReview,
  isRetryableIndustryResearchAuditReason,
  isSupportedIndustryDraft
};
