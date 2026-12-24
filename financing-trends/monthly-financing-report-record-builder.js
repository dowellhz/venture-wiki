"use strict";

const { ENTRY_STATES, setInitialEntryStatus } = require("../entry/entry-state-machine.js");

function buildMonthlyFinancingReportEntry(input = {}) {
  return setInitialEntryStatus(buildBaseRecord(input), ENTRY_STATES.PUBLISHED);
}

function buildMonthlyFinancingReportDraft(input = {}) {
  const base = buildBaseRecord(input);
  const research = input.research || {};
  const auditUnavailable = research.factAudit?.auditUnavailable === true
    || research.quality?.factAudit?.available === false;
  const reason = String(research.error || research.quality?.reason || "报告需要复审").trim();
  return {
    ...setInitialEntryStatus(base, ENTRY_STATES.DRAFT),
    id: `draft_${base.id}`,
    lifecycleStatus: ENTRY_STATES.DRAFT,
    quality: research.quality || null,
    confidence: auditUnavailable ? "审计服务暂不可用，等待自动复审" : "报告已生成，等待人工复审",
    data: {
      finalEntryCandidateId: base.id,
      reviewReason: reason
    },
    researchPlan: {
      ...base.researchPlan,
      autoPublishEligible: false,
      blockingReasons: reason ? [reason] : [],
      warnings: research.quality?.warnings || [],
      reaudit: {
        status: auditUnavailable ? "retryable" : "human_review",
        retryable: auditUnavailable,
        attempts: 0,
        error: reason
      }
    }
  };
}

function buildMonthlyFinancingDeliveryKinds(durableDeliveryEnabled = false) {
  return durableDeliveryEnabled === true || durableDeliveryEnabled === "1" ? ["monthly-financing-email"] : [];
}

function buildBaseRecord({
  id,
  title,
  linkedReport,
  summary,
  digest = {},
  research = {},
  evidenceBundle = null,
  evidenceArtifactRef = null,
  variant = "",
  variantConfig = {},
  outputPath = "",
  now = new Date().toISOString()
} = {}) {
  return {
    id: String(id || "").trim(),
    title: String(title || "").trim(),
    type: "速递",
    summary: String(summary || "").trim(),
    companyIntro: String(linkedReport || "").trim(),
    sections: {},
    renderMode: "markdown",
    sourceIds: [],
    tags: variantConfig.tags || [],
    researchTemplate: variantConfig.researchTemplate || "",
    researchPlan: {
      engine: "open_deep_research",
      template: variantConfig.researchTemplate || "",
      renderMode: "markdown",
      threadId: research.threadId || "",
      assistantId: research.assistantId || "",
      quality: research.quality || null,
      evidenceBundle,
      evidenceArtifactRef,
      from: digest.from,
      to: digest.to,
      digestId: digest.id || ""
    },
    financingTrend: {
      region: digest.region,
      variant,
      from: digest.from,
      to: digest.to,
      digestId: digest.id || "",
      eventCount: digest.eventCount || 0,
      disclosedAmountCount: digest.disclosedAmountCount || 0,
      totalDisclosedAmountCny: digest.totalDisclosedAmountCny || 0,
      outputDir: outputPath,
      deliveryKinds: Array.isArray(variantConfig.deliveryKinds) ? variantConfig.deliveryKinds : []
    },
    financingGrowth: digest.financingGrowth && typeof digest.financingGrowth === "object"
      ? digest.financingGrowth
      : null,
    reportCharts: digest.reportCharts && typeof digest.reportCharts === "object"
      ? digest.reportCharts
      : null,
    createdAt: String(digest.generatedAt || research.completedAt || now),
    ingestedAt: String(digest.generatedAt || research.completedAt || now),
    updatedAt: now
  };
}

module.exports = {
  buildMonthlyFinancingDeliveryKinds,
  buildMonthlyFinancingReportDraft,
  buildMonthlyFinancingReportEntry
};
