"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  applyCompanyFundingFacts
} = require("./company-funding-adapter.js");
const {
  createCompanyFundingService
} = require("../shared-company/funding/company-funding-service.js");
const {
  fundingClaimsFromEvents
} = require("../shared-company/funding/funding-claim-model.js");
const {
  createCompanyFundingParticipantReviewPlan,
  validateCompanyFundingParticipantReviewPlan
} = require("./company-funding-participant-review-plan.js");

function createCompanyFundingParticipantRepairService({
  readEntry,
  readEvidencePages,
  reviewCompanyFunding,
  commitRepair = null,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  const auditRecorder = createAuditRecorder(appendAuditEvent);
  const fundingService = createCompanyFundingService({
    entityType: "公司",
    projectionKind: "company_funding_projection"
  });

  async function auditEntry(entry = {}) {
    if (!entry.id || entry.type !== "公司") {
      return Result.ok({ status: "skipped", reason: "unsupported_entry", findings: [] });
    }
    const bundle = fundingService.build(entry);
    return Result.ok({
      status: "audited",
      entryId: entry.id,
      title: entry.title || "",
      findings: buildFundingParticipantFindings(entry, bundle),
      canonicalEvents: bundle.canonicalEvents
    });
  }

  async function repairEntry({
    entryId = "",
    execute = false,
    actor = "公司融资参与方自动修复",
    reviewPlan = null,
    deploymentCommit = "",
    context = {}
  } = {}) {
    const entry = await readEntry?.(entryId);
    if (!entry) return Result.fail(`公司条目不存在：${entryId}`);
    const auditResult = await auditEntry(entry);
    if (!auditResult.ok || !auditResult.findings.length) {
      return Result.ok({
        status: "clean",
        entryId,
        written: false,
        findings: auditResult.findings || []
      });
    }
    const pages = await readEvidencePages?.(entry, auditResult.canonicalEvents) || [];
    const validatedPlan = reviewPlan
      ? validateCompanyFundingParticipantReviewPlan({
          plan: reviewPlan,
          entry,
          events: auditResult.canonicalEvents,
          pages,
          deploymentCommit
        })
      : null;
    if (validatedPlan && !validatedPlan.ok) {
      return Result.fail(validatedPlan.error, {
        entryId,
        written: false,
        findings: auditResult.findings
      });
    }
    const review = validatedPlan
      ? Result.ok({ reviews: validatedPlan.reviews })
      : await reviewCompanyFunding?.(entry, auditResult.canonicalEvents, pages, {
          ...context,
          actor
        });
    if (!review?.ok) {
      return Result.fail(review?.error || "公司融资参与方复核失败", {
        entryId,
        written: false,
        findings: auditResult.findings,
        reviews: review?.reviews || []
      });
    }
    const reviews = review.reviews || [];
    const unresolvedReviews = reviews.filter((item) => item?.decision === "unresolved");
    const generatedPlan = !reviewPlan && !unresolvedReviews.length && deploymentCommit
      ? createCompanyFundingParticipantReviewPlan({
          entry,
          events: auditResult.canonicalEvents,
          pages,
          reviews,
          deploymentCommit,
          createdAt: now()
        })
      : null;
    if (generatedPlan && !generatedPlan.ok) {
      return Result.fail(generatedPlan.error, {
        entryId,
        written: false,
        findings: auditResult.findings,
        reviews
      });
    }
    const reviewedEvents = reviews
      .filter((item) => item?.event)
      .map((item) => item.event);
    const claims = fundingClaimsFromEvents({
      id: entry.id,
      type: "公司",
      fundingEvents: reviewedEvents
    });
    const next = applyCompanyFundingFacts({
      ...entry,
      fundingEvents: reviewedEvents,
      fundingFactsVersion: 1,
      fundingClaims: claims,
      updatedAt: now()
    }, {
      generatedAt: now(),
      authoritativeEventsOnly: true
    });
    const preview = {
      status: unresolvedReviews.length
        ? "blocked"
        : execute ? "ready_to_write" : "dry_run",
      entryId,
      written: false,
      findings: auditResult.findings,
      reviews: review.reviews || [],
      beforeRevision: entry.fundingProjection?.sourceRevision || "",
      afterRevision: next.fundingProjection?.sourceRevision || "",
      beforeEvents: auditResult.canonicalEvents.length,
      afterEvents: next.canonicalFundingEvents?.length || 0,
      reviewPlan: reviewPlan || generatedPlan?.plan || null,
      next
    };
    if (unresolvedReviews.length) {
      const message = `融资参与方复核仍有 ${unresolvedReviews.length} 个未解决事件，已保留原条目且未写入`;
      if (execute) return Result.fail(message, preview);
      return Result.ok({ ...preview, blockedReason: message });
    }
    if (!execute) return Result.ok(preview);
    if (typeof commitRepair !== "function") {
      return Result.fail("融资参与方修复原子命令不可用", preview);
    }
    const committed = await commitRepair({
      entryId,
      nextEntry: next,
      actor,
      reason: "公司融资参与方语义修复前快照",
      source: "company_funding_participant_repair",
      expectedRevision: entry.entryRevision
    });
    if (!committed?.ok) {
      return Result.fail(committed?.error || "融资参与方修复提交失败", preview);
    }
    await recordAppliedAudit({ entry, preview, actor, versionId: committed.versionId || "" });
    return Result.ok({
      ...preview,
      status: "written",
      written: true,
      versionId: committed.versionId || ""
    });
  }

  async function recordAppliedAudit({ entry, preview, actor, versionId }) {
    await auditRecorder.record("company.funding_participant_repair.applied", {
      actor,
      entryId: entry.id,
      companyName: entry.title || "",
      versionId,
      findings: preview.findings.map((finding) => finding.code),
      beforeRevision: preview.beforeRevision,
      afterRevision: preview.afterRevision
    }).catch(() => {});
  }

  return { auditEntry, repairEntry };
}

function buildFundingParticipantFindings(entry = {}, bundle = {}) {
  const findings = [];
  const events = Array.isArray(bundle.canonicalEvents) ? bundle.canonicalEvents : [];
  for (const event of events) {
    const modernParticipants = [
      ...(event.equityInvestors || []),
      ...(event.debtProviders || []),
      ...(event.otherParticipants || [])
    ];
    if (
      (event.investors || []).length
      && (!modernParticipants.length || event.fieldEvidence?.investors)
    ) {
      findings.push(finding("legacy_investor_role_unresolved", event));
    }
    if (event.reviewStatus === "conflict") {
      findings.push(finding("participant_role_conflict", event));
    }
    for (const [fieldKey, participants] of Object.entries({
      equityInvestors: event.equityInvestors || [],
      debtProviders: event.debtProviders || [],
      otherParticipants: event.otherParticipants || []
    })) {
      if (!participants.length) continue;
      const evidence = event.fieldEvidence?.[fieldKey];
      if (!evidence?.sourceRefs?.length || evidence.projectionEligible === false) {
        findings.push(finding("participant_evidence_missing", event, fieldKey));
      }
    }
  }
  if (
    entry.fundingProjection?.sourceRevision
    && bundle.projection?.sourceRevision
    && entry.fundingProjection.sourceRevision !== bundle.projection.sourceRevision
  ) {
    findings.push({
      code: "funding_projection_drift",
      eventId: "",
      fieldKey: "",
      severity: "medium"
    });
  }
  return dedupeFindings(findings);
}

function finding(code, event = {}, fieldKey = "") {
  return {
    code,
    eventId: event.id || "",
    fieldKey,
    severity: code === "participant_role_conflict" ? "high" : "medium"
  };
}

function dedupeFindings(findings = []) {
  const seen = new Set();
  return findings.filter((item) => {
    const key = [item.code, item.eventId, item.fieldKey].join("|");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

module.exports = {
  buildFundingParticipantFindings,
  createCompanyFundingParticipantRepairService
};
