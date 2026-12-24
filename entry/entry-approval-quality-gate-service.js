"use strict";

const { computeDraftQuality } = require("../quality/public.js");
const {
  evaluateCompanyPublishGate,
  buildCompanyQualityGateAudit
} = require("../company/entry-integration-public.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  createQualityDecision,
  qualityDecisionSubject
} = require("../quality/public.js");

const ENTRY_QUALITY_POLICY_VERSION = "entry-quality-policy-v1";

function createEntryApprovalQualityGateService({
  minParsedTextLength,
  companyQualityPolicy = null,
  evaluateProspectusPublication = evaluateNoopProspectusPublication,
  appendAuditEvent,
  stateWriter = null,
  writeState = null
} = {}) {
  const persistence = stateWriter || (writeState ? { write: writeState } : null);
  const audit = createAuditRecorder(appendAuditEvent);
  const prospectusPublicationPolicy = typeof evaluateProspectusPublication === "function"
    ? evaluateProspectusPublication
    : evaluateNoopProspectusPublication;
  async function evaluateApprovalQualityGate({
    state,
    draft,
    draftSources,
    payload = {},
    options = {},
    reviewer,
    title,
    type,
    summary,
    companyIntro,
    companyIntroData,
    sections
  }) {
    const decisionSubject = qualityDecisionSubject({
      ...draft,
      title,
      type,
      summary,
      companyIntro,
      companyIntroData,
      sections
    });
    const prospectusGate = prospectusPublicationPolicy({ draft, report: companyIntro });
    let prospectusReviewStatus = "";
    if (prospectusGate.applies) {
      prospectusReviewStatus = prospectusGate.disposition.status || "";
      if (options.audit !== false) {
        await audit.record("prospectus.quality_gate", {
          actor: reviewer,
          draftId: draft.id,
          title,
          publishDecision: prospectusGate.blocked ? "blocked" : "allowed",
          reviewStatus: prospectusGate.disposition.status,
          reasons: prospectusGate.reasons,
          bypassRequested: payload.bypassQualityGate === true
        });
      }
      if (prospectusGate.blocked) {
        const decision = buildQualityDecision({
          quality: prospectusGate.quality,
          profile: "prospectus_publish",
          outcome: "blocked",
          gateDecision: prospectusReviewStatus || "blocked",
          reason: prospectusGate.reasons[0] || "招股书解读发布门禁未通过",
          bypassRequested: payload.bypassQualityGate === true,
          autoApproved: payload.autoApproved === true,
          prospectusReviewStatus,
          subject: decisionSubject
        });
        draft.quality = prospectusGate.quality;
        if (options.persist !== false) await persistence.write(state);
        await audit.record("draft.approve.blocked", {
          actor: reviewer,
          draftId: draft.id,
          title,
          reason: prospectusGate.reasons[0] || "招股书解读发布门禁未通过",
          findings: prospectusGate.reasons,
          qualityProfile: "prospectus_publish"
        });
        return {
          quality: prospectusGate.quality,
          decision,
          blocked: {
            ok: false,
            error: `该招股书解读仍有发布阻断项：${prospectusGate.reasons.join("；")}。请修复并重新审计后再发布。`,
            quality: prospectusGate.quality,
            qualityDecision: decision,
            reviewDisposition: prospectusGate.disposition,
            state
          }
        };
      }
    }
    const quality = computeDraftQuality({
      draft: { ...draft, title, type, summary, companyIntro, companyIntroData, sections },
      sources: draftSources,
      minParsedTextLength,
      qualityProfile: payload.qualityProfile || "",
      companyQualityPolicy
    });
    const companyGate = evaluateCompanyPublishGate({
      draft: { ...draft, title, type },
      quality,
      autoApproved: payload.autoApproved === true,
      qualityProfile: payload.qualityProfile || "",
      config: payload.qualityGateConfig || {}
    });
    const bypassRequested = payload.bypassQualityGate === true;
    const enforced = Boolean(companyGate.blocked && (!bypassRequested || companyGate.fatalBlocked || companyGate.autoPublishBlocked));
    const publishDecision = enforced ? "blocked" : (companyGate.blocked ? "bypassed" : "allowed");
    const decision = buildQualityDecision({
      quality,
      profile: payload.qualityProfile || draft.qualityProfile || "default",
      outcome: publishDecision,
      gateDecision: companyGate.blocked ? "blocked" : (quality.status || "ready"),
      reason: companyGate.reason || "",
      bypassRequested,
      autoApproved: payload.autoApproved === true,
      fatalBlocked: companyGate.fatalBlocked,
      autoPublishBlocked: companyGate.autoPublishBlocked,
      prospectusReviewStatus,
      subject: decisionSubject
    });
    if (type === "公司" && options.audit !== false) {
      await audit.record("company.quality_gate", buildCompanyQualityGateAudit({
        draft: { ...draft, title, type },
        quality,
        gate: companyGate,
        actor: reviewer,
        enforcement: {
          enforced,
          bypassRequested,
          publishDecision
        }
      }));
    }
    if (enforced) {
      draft.quality = quality;
      if (options.persist !== false) await persistence.write(state);
      await audit.record("draft.approve.blocked", {
        actor: reviewer,
        draftId: draft.id,
        title,
        reason: companyGate.reason || "草稿质量门禁未通过",
        qualityScore: quality.score,
        findings: quality.findings.map((finding) => finding.category)
      });
      return {
        quality,
        decision,
        blocked: {
          ok: false,
          error: `${companyGate.reason || "草稿质量门禁未通过"}，请先修复后再发布。评分 ${quality.score}`,
          quality,
          qualityDecision: decision,
          state
        }
      };
    }
    return { quality, decision, blocked: null };
  }

  return { evaluateApprovalQualityGate };
}

function evaluateNoopProspectusPublication() {
  return { applies: false, blocked: false, reasons: [] };
}

function buildQualityDecision({
  quality = {},
  profile = "default",
  outcome,
  gateDecision,
  reason = "",
  bypassRequested = false,
  autoApproved = false,
  fatalBlocked = false,
  autoPublishBlocked = false,
  prospectusReviewStatus = "",
  subject = {}
} = {}) {
  const contract = createQualityDecision({
    subject,
    policyVersion: ENTRY_QUALITY_POLICY_VERSION,
    profile,
    outcome,
    findings: quality.findings || [],
    repairPlan: quality.repairPlan || null,
    metadata: {
      gateDecision: String(gateDecision || quality.status || ""),
      reason: String(reason || ""),
      bypassRequested: Boolean(bypassRequested),
      autoApproved: Boolean(autoApproved),
      fatalBlocked: Boolean(fatalBlocked),
      autoPublishBlocked: Boolean(autoPublishBlocked),
      prospectusReviewStatus: String(prospectusReviewStatus || "")
    }
  });
  return Object.freeze({
    ...contract,
    policyVersion: ENTRY_QUALITY_POLICY_VERSION,
    profile: String(profile || "default"),
    outcome: String(outcome || "blocked"),
    gateDecision: String(gateDecision || quality.status || ""),
    reason: String(reason || ""),
    bypassRequested: Boolean(bypassRequested),
    autoApproved: Boolean(autoApproved),
    fatalBlocked: Boolean(fatalBlocked),
    autoPublishBlocked: Boolean(autoPublishBlocked),
    prospectusReviewStatus: String(prospectusReviewStatus || ""),
    quality
  });
}

module.exports = {
  ENTRY_QUALITY_POLICY_VERSION,
  buildQualityDecision,
  createEntryApprovalQualityGateService
};
