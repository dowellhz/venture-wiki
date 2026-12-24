"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  buildIndustryResearchAuditProtocolRepairPrompt,
  hasExecutableIndustryResearchAuditProtocol,
  normalizeReportIntegrity
} = require("./industry-research-audit-protocol-service.js");
const {
  buildIndustryResearchAuditPrompt,
  collectReportSectionExcerpts,
  collectReportSectionTails
} = require("./industry-research-audit-prompt-service.js");

function createIndustryResearchAuditService({
  structuredJsonModelService = null,
  appendAuditEvent = async () => {},
  minRelevanceConfidence = 0.7,
  minIntegrityConfidence = 0.75
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function auditResearch(input = {}, context = {}) {
    const pages = normalizeAuditPages(input.pages);
    const report = String(input.report || "").trim();
    if (!structuredJsonModelService?.generateJson) {
      return Result.fail("行业研究证据审计服务未配置", unavailableAudit(pages, report));
    }
    context.reportProgress?.({
      stage: "industry-evidence-audit",
      stageIndex: 1,
      message: `正在审计「${clip(input.title, 120)}」的来源相关性与报告完整性。`,
      detail: `候选来源：${pages.length}；报告长度：${report.length}`
    });
    let generated = await structuredJsonModelService.generateJson({
      label: "行业研究来源与完整性审计",
      operation: "industry_research_evidence_audit",
      checkpointVersion: "industry-research-evidence-audit-v1",
      prompt: buildIndustryResearchAuditPrompt({
        title: input.title,
        researchTemplate: input.researchTemplate,
        planning: input.planning,
        report,
        pages
      }),
      timeoutMs: 90000,
      maxTokens: 5000,
      maxAttempts: 2,
      usageType: "公司研究",
      auditMeta: {
        title: clip(input.title, 300),
        researchTemplate: input.researchTemplate || "",
        pageCount: pages.length,
        reportLength: report.length
      }
    }, context);
    if (!generated.ok) {
      await audit.record("industry.research.evidence_audit_failed", {
        actor: "行业研究证据审计",
        title: input.title || "",
        reason: generated.error || "结构化审计模型失败"
      }).catch(() => {});
      context.reportProgress?.({
        stage: "industry-evidence-audit",
        stageIndex: 1,
        status: "warn",
        message: "行业研究证据审计暂不可用，生成内容将保留为草稿。",
        detail: generated.error || "结构化审计模型失败"
      });
      return Result.fail(generated.error || "行业研究证据审计失败", unavailableAudit(pages, report));
    }
    if (!hasExecutableIndustryResearchAuditProtocol(generated.value, report)) {
      const repaired = await structuredJsonModelService.generateJson({
        label: "行业研究审计协议修复",
        operation: "industry_research_evidence_audit_protocol_repair",
        checkpointVersion: "industry-research-evidence-audit-repair-v1",
        prompt: buildIndustryResearchAuditProtocolRepairPrompt({
          basePrompt: buildIndustryResearchAuditPrompt({
            title: input.title,
            researchTemplate: input.researchTemplate,
            planning: input.planning,
            report,
            pages
          }),
          previousValue: generated.value
        }),
        timeoutMs: 90000,
        maxTokens: 5000,
        maxAttempts: 1,
        usageType: "公司研究",
        auditMeta: {
          title: clip(input.title, 300),
          researchTemplate: input.researchTemplate || "",
          pageCount: pages.length,
          reportLength: report.length,
          repairReason: "missing_executable_report_review"
        }
      }, context);
      const repairedProtocol = repaired.ok
        && hasExecutableIndustryResearchAuditProtocol(repaired.value, report);
      await audit.record("industry.research.evidence_audit_protocol_retried", {
        actor: "行业研究证据审计",
        title: input.title || "",
        repaired: repairedProtocol,
        reason: repaired.ok ? "模型返回协议仍不完整" : (repaired.error || "协议修复调用失败"),
        model: repaired.model || generated.model || ""
      }).catch(() => {});
      if (repairedProtocol) generated = repaired;
    }
    const normalized = normalizeIndustryResearchAudit(generated.value, {
      pages,
      report,
      planning: input.planning,
      minRelevanceConfidence,
      minIntegrityConfidence
    });
    await audit.record("industry.research.evidence_audited", {
      actor: "行业研究证据审计",
      title: input.title || "",
      acceptedSources: normalized.acceptedPages.length,
      rejectedSources: normalized.rejectedPages.length,
      reportIntegrityBlocked: normalized.reportIntegrity.blocking,
      reportIntegrityFindings: normalized.reportIntegrity.findings.length,
      highRiskFactFindings: normalized.factFindings.filter((item) => item.severity === "critical" || item.severity === "high").length,
      coveredSections: normalized.sectionCoverage.covered,
      totalSections: normalized.sectionCoverage.total,
      model: generated.model || ""
    }).catch(() => {});
    await audit.record("industry.research.section_coverage_audited", {
      actor: "行业研究证据审计",
      title: input.title || "",
      coveredSections: normalized.sectionCoverage.covered,
      totalSections: normalized.sectionCoverage.total,
      uncoveredHighRiskSections: normalized.sectionCoverage.sections
        .filter((item) => !item.covered && (item.claimRisk === "critical" || item.claimRisk === "high"))
        .map((item) => item.sectionId)
    }).catch(() => {});
    context.reportProgress?.({
      stage: "industry-evidence-audit",
      stageIndex: 1,
      status: normalized.reportIntegrity.blocking ? "warn" : "success",
      message: normalized.reportIntegrity.blocking
        ? "来源审计完成，报告完整性问题将进入一次自动修复。"
        : "来源相关性与报告完整性审计完成。",
      detail: `采纳来源：${normalized.acceptedPages.length}；排除来源：${normalized.rejectedPages.length}；完整性问题：${normalized.reportIntegrity.findings.length}`
    });
    return Result.ok({ ...normalized, model: generated.model || "" });
  }

  return { auditResearch };
}

function normalizeIndustryResearchAudit(payload = {}, {
  pages = [],
  report = "",
  planning = null,
  minRelevanceConfidence = 0.7,
  minIntegrityConfidence = 0.75
} = {}) {
  const reviewsByIndex = new Map();
  const sectionIds = new Set((Array.isArray(planning?.sections) ? planning.sections : []).map((item) => item.id).filter(Boolean));
  const questionIds = new Set((Array.isArray(planning?.questions) ? planning.questions : []).map((item) => item.id).filter(Boolean));
  for (const item of Array.isArray(payload.sourceReviews) ? payload.sourceReviews : []) {
    const index = Number(item?.index);
    if (!Number.isInteger(index) || index < 0 || index >= pages.length || reviewsByIndex.has(index)) continue;
    const confidence = clampConfidence(item.confidence);
    reviewsByIndex.set(index, {
      index,
      relevant: item.relevant === true && confidence >= minRelevanceConfidence,
      confidence,
      reason: clip(item.reason, 400),
      evidenceTopics: stringList(item.evidenceTopics, 8, 120),
      supportedSectionIds: supportedIds(item.supportedSectionIds, sectionIds),
      supportedQuestionIds: supportedIds(item.supportedQuestionIds, questionIds),
      supportType: normalizeSupportType(item.supportType)
    });
  }
  const sourceReviews = pages.map((_page, index) => reviewsByIndex.get(index) || {
    index,
    relevant: false,
    confidence: 0,
    reason: "模型未返回该来源的相关性判断",
    evidenceTopics: [],
    supportedSectionIds: [],
    supportedQuestionIds: [],
    supportType: ""
  });
  const acceptedPages = [];
  const rejectedPages = [];
  for (const review of sourceReviews) {
    const page = { ...stripAuditEnvelope(pages[review.index]), relevanceReview: review };
    (review.relevant ? acceptedPages : rejectedPages).push(page);
  }
  return {
    sourceReviews,
    acceptedPages,
    rejectedPages,
    sectionCoverage: buildSectionCoverage(planning, sourceReviews),
    factFindings: normalizeFactFindings(payload.reportReview?.factFindings, report, pages.length),
    reportIntegrity: normalizeReportIntegrity(payload.reportReview, report, minIntegrityConfidence)
  };
}

function buildSectionCoverage(planning, sourceReviews = []) {
  const sections = Array.isArray(planning?.sections) ? planning.sections : [];
  const coverage = sections.map((section) => {
    const supportingSourceIndexes = sourceReviews
      .filter((review) => review.relevant && review.supportedSectionIds.includes(section.id))
      .map((review) => review.index);
    return {
      sectionId: section.id,
      title: section.title || "",
      claimRisk: section.claimRisk || "medium",
      supportingSourceIndexes,
      covered: supportingSourceIndexes.length > 0
    };
  });
  return {
    total: coverage.length,
    covered: coverage.filter((item) => item.covered).length,
    sections: coverage
  };
}

function supportedIds(values, allowed) {
  const ids = stringList(values, 12, 80);
  return allowed.size ? ids.filter((id) => allowed.has(id)) : ids;
}

function normalizeSupportType(value) {
  const allowed = new Set([
    "official_product_fact",
    "technical_evidence",
    "market_evidence",
    "policy_evidence",
    "company_evidence",
    "background",
    "other"
  ]);
  const type = String(value || "").trim();
  return allowed.has(type) ? type : (type ? "other" : "");
}

function stripAuditEnvelope(page = {}) {
  const normalized = { ...page };
  delete normalized.auditIndex;
  delete normalized.auditInput;
  return normalized;
}

function normalizeFactFindings(values, report = "", pageCount = 0) {
  const allowedCodes = new Set(["unsupported_hard_fact", "contradictory_hard_fact", "entity_ambiguity"]);
  const allowedSeverities = new Set(["critical", "high", "medium", "low"]);
  return (Array.isArray(values) ? values : []).map((item) => {
    const code = String(item?.code || "").trim();
    const requestedSeverity = String(item?.severity || "").trim().toLowerCase();
    const quote = String(item?.quote || "").trim();
    if (!allowedCodes.has(code) || !allowedSeverities.has(requestedSeverity)) return null;
    if (!quote || quote.length > 500 || !String(report).includes(quote)) return null;
    const assertionMode = normalizeAssertionMode(item.assertionMode);
    const severity = code === "unsupported_hard_fact"
      && assertionMode !== "asserted"
      && (requestedSeverity === "critical" || requestedSeverity === "high")
      ? "medium"
      : requestedSeverity;
    return {
      code,
      severity,
      assertionMode,
      section: clip(item.section, 160),
      quote,
      reason: clip(item.reason, 500),
      supportedSourceIndexes: (Array.isArray(item.supportedSourceIndexes) ? item.supportedSourceIndexes : [])
        .map(Number)
        .filter((index) => Number.isInteger(index) && index >= 0 && index < pageCount)
        .slice(0, 12),
      resolved: false
    };
  }).filter(Boolean).slice(0, 16);
}

function normalizeAssertionMode(value) {
  const mode = String(value || "").trim().toLowerCase();
  return ["asserted", "qualified", "hypothesis"].includes(mode) ? mode : "asserted";
}
function normalizeAuditPages(pages = []) {
  return (Array.isArray(pages) ? pages : []).slice(0, 12).map((page, index) => ({
    index,
    url: String(page?.url || "").trim(),
    title: clip(page?.title, 300),
    content: clip(page?.rawMarkdown || page?.rawText || page?.text, 2800),
    page
  })).filter((item) => item.url || item.title || item.content).map((item, index) => ({
    ...item.page,
    auditIndex: index,
    auditInput: {
      index,
      url: item.url,
      title: item.title,
      content: item.content
    }
  }));
}

function unavailableAudit(pages = [], report = "") {
  return {
    sourceReviews: [],
    acceptedPages: [],
    rejectedPages: pages,
    factFindings: [],
    sectionCoverage: { total: 0, covered: 0, sections: [] },
    reportIntegrity: {
      available: false,
      skipped: !report,
      complete: false,
      blocking: Boolean(report),
      confidence: 0,
      findings: [],
      reason: "行业研究证据审计服务不可用"
    }
  };
}

function stringList(values, limit, maxLength) {
  return Array.from(new Set((Array.isArray(values) ? values : [])
    .map((value) => clip(value, maxLength))
    .filter(Boolean))).slice(0, limit);
}

function clampConfidence(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(1, number)) : 0;
}

function clip(value, maxLength) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > maxLength ? text.slice(0, maxLength) : text;
}

module.exports = {
  buildIndustryResearchAuditPrompt,
  buildIndustryResearchAuditProtocolRepairPrompt,
  collectReportSectionExcerpts,
  collectReportSectionTails,
  createIndustryResearchAuditService,
  hasExecutableIndustryResearchAuditProtocol,
  normalizeIndustryResearchAudit,
  normalizeReportIntegrity,
  normalizeFactFindings
};
