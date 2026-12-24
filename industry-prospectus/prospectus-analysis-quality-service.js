"use strict";

const { normalizeDocumentText } = require("../shared/document-analysis-utils.js");
const { inspectProspectusAiHypothesisAppendix } = require("./prospectus-ai-hypothesis-service.js");
const { inspectProspectusAnalysisDepth } = require("./prospectus-analysis-depth-service.js");
const { inspectProspectusReportContract } = require("./prospectus-report-contract-quality-service.js");
const { inspectProspectusValuationScenarios } = require("./prospectus-valuation-scenario-quality-service.js");
const { parseProspectusMarkdownDocument } = require("./prospectus-markdown-document-service.js");
const { FUNDAMENTAL_STANCES } = require("./prospectus-stance-policy.js");
const {
  PROSPECTUS_ANALYSIS_SECTIONS,
  REQUIRED_DUE_DILIGENCE_SUBSECTIONS
} = require("./prospectus-report-contract.js");

function inspectProspectusAnalysisQuality(markdown = "", { researchDossier = null, generation = {} } = {}) {
  const text = normalizeDocumentText(markdown);
  if (text.length < 2500) return fail("招股书解读过短", { findings: [finding("report_too_short", "招股书解读过短", "fatal", true)] });
  if (/(?:\bfc_\d{3}\b|事实审计说明|原始报告(?:错误|修正|所称|将|中))/iu.test(text)) {
    return fail("包含内部事实修复痕迹", { findings: [finding("internal_repair_trace", "包含内部事实修复痕迹", "fatal", true)] });
  }
  const contract = inspectProspectusReportContract(text);
  const presentSections = contract.presentSections;
  const findings = [];
  if (contract.missingSections.length) {
    findings.push(finding("core_sections_missing", `缺少核心栏目：${contract.missingSections.join("、")}`, "repairable", true, contract.repairFindings));
  }
  if (contract.missingBlocks.length) {
    findings.push(finding("due_diligence_blocks_missing", `缺少尽调栏目：${contract.missingBlocks.join("、")}`, "repairable", false, contract.repairFindings));
  }
  const externalSourceCount = Math.max(
    Number(generation.inputSourceCount || 0),
    Number(researchDossier?.generation?.inputSourceCount || 0)
  );
  const referenceSeverity = externalSourceCount > 0 ? "repairable" : "warning";
  const referenceSection = readReferenceSection(text);
  if (!FUNDAMENTAL_STANCES.some((stance) => hasMarkdownLabelValue(text, "基本面判断", stance))) {
    findings.push(finding("stance_noncanonical", "缺少明确基本面判断", "warning"));
  }
  if (!hasMarkdownLabel(text, "核心矛盾")) findings.push(finding("core_conflict_missing", "缺少核心矛盾", "warning"));
  if (!hasMarkdownLabelValue(text, "判断置信度", "(?:较?高|偏高|中偏高|中高|中等|中|中低|中偏低|偏低|较?低)")) {
    findings.push(finding("confidence_missing", "缺少判断置信度", "warning"));
  }
  const hasProspectusFacts = /(招股书事实|招股书披露|根据招股书|招股书(?:第\s*\d+\s*页|\s*Page))/iu.test(text);
  const hasAnalystJudgment = /(系统判断|基本面判断)/u.test(text);
  if (!hasProspectusFacts || !hasAnalystJudgment) findings.push(finding("evidence_role_missing", "未区分招股书事实与系统判断", "warning"));
  if (!/(反向证据|反方证据|反证)/u.test(text)) findings.push(finding("counter_evidence_missing", "缺少反向证据", "warning"));
  if (!/(推翻结论|失效条件|观点失效)/u.test(text)) findings.push(finding("invalidation_missing", "缺少观点失效条件", "warning"));
  if (!referenceSection.present) {
    findings.push(finding(
      "reference_section_missing",
      externalSourceCount > 0 ? "缺少参考来源章节" : "未取得外部来源，正文仅使用招股书页码证据",
      referenceSeverity
    ));
  }
  const pageRefs = new Set(Array.from(text.matchAll(/(?:第\s*(\d+)\s*页|Page\s*(\d+)|P\.?\s*(\d+))/giu)).map((match) => match[1] || match[2] || match[3]));
  if (pageRefs.size < 6) findings.push(finding("page_evidence_insufficient", "招股书页码证据不足", "repairable"));
  if (referenceSection.present && !/https?:\/\/[^\s)）]+/i.test(referenceSection.body)) {
    findings.push(finding(
      "reference_url_missing",
      externalSourceCount > 0 ? "正式参考来源缺少 URL" : "未取得可列示 URL，正文仅使用招股书页码证据",
      referenceSeverity
    ));
  }
  if (looksTruncated(text)) findings.push(finding("report_truncated", "招股书解读疑似截断", "fatal", true));
  const hypothesisAppendix = inspectProspectusAiHypothesisAppendix(text);
  if (!hypothesisAppendix.ok) findings.push(finding("ai_hypothesis_invalid", hypothesisAppendix.reason, "repairable"));
  const dossierFinding = inspectResearchDossier(researchDossier);
  if (dossierFinding) findings.push(finding("unsafe_anonymous_mapping", dossierFinding, "fatal", true));
  const valuationScenarios = inspectProspectusValuationScenarios(text, {
    applies: generation.depthProfile === "deep",
    researchDossier
  });
  if (!valuationScenarios.ok) {
    findings.push(finding("valuation_scenarios_incomplete", valuationScenarios.reason, "repairable", false, valuationScenarios.repairFindings));
  }
  const depth = inspectProspectusAnalysisDepth(text, generation);
  if (!depth.ok) findings.push(classifyDepthFinding(depth.reason));
  if (findings.length) {
    return fail(findings[0].reason, {
      presentSections,
      missingSections: contract.missingSections,
      pageReferenceCount: pageRefs.size,
      repairFindings: findings.flatMap((item) => item.repairFindings || []),
      findings,
      depth,
      valuationScenarios
    });
  }
  return {
    ok: true,
    presentSections,
    missingSections: [],
    pageReferenceCount: pageRefs.size,
    stance: FUNDAMENTAL_STANCES.find((value) => hasMarkdownLabelValue(text, "基本面判断", value)) || "",
    depth,
    valuationScenarios,
    findings: [],
    warnings: [
      ...(researchDossier ? buildDossierWarnings(researchDossier) : ["未提供结构化尽调档案，兼容旧报告通过。"]),
      ...(valuationScenarios.warning ? [valuationScenarios.warning] : []),
      ...(hypothesisAppendix.present ? [`包含 ${hypothesisAppendix.hypothesisCount} 项 AI 推演（均已明确标注），按附录宽松审计策略处理。`] : [])
    ]
  };
}

function inspectResearchDossier(dossier) {
  if (!dossier) return "";
  const unsafeMapping = (dossier.anonymousEntityMappings || []).find((item) => item?.status === "verified" && (
    !item.evidenceIds?.length || !Object.values(item.matchingDimensions || {}).every(Boolean)
  ));
  if (unsafeMapping) return `匿名主体实名映射证据不足：${unsafeMapping.anonymousLabel || "未知主体"}`;
  return "";
}

function buildDossierWarnings(dossier) {
  const warnings = [];
  const inputSourceCount = Number(dossier.generation?.inputSourceCount || 0);
  const claimCoverageRatio = Number(dossier.coverage?.claimCoverageRatio || 0);
  const acceptedExternalInsightCount = Number(dossier.coverage?.acceptedExternalInsightCount || 0);
  const scenarios = new Set((dossier.valuationScenarios || []).map((item) => item?.scenario));
  const factDiagnostics = Array.isArray(dossier.factLedger?.diagnostics) ? dossier.factLedger.diagnostics : [];
  const conflictedRelations = (dossier.factLedger?.relations || []).filter((item) => item?.status === "conflicted");
  if (dossier.generation?.status === "degraded") warnings.push("结构化尽调档案已降级；外部来源仍可按原文带归因补充，但不得据此形成高风险确定结论。 ");
  if (!Array.isArray(dossier.claims) || dossier.claims.length < 3) warnings.push("结构化尽调重大主张不足，不能据此形成强外部验证结论。 ");
  if (inputSourceCount >= 3 && (!Array.isArray(dossier.evidence) || dossier.evidence.length < 3)) warnings.push("部分外部来源未形成结构化归因；仍可按 W 来源带归因补充普通内容，高风险结论不得升级为已核验事实。 ");
  if (inputSourceCount > 0 && acceptedExternalInsightCount === 0) warnings.push("外部来源尚未形成 externalInsights；生成器应直接按 W 来源补充招股书缺失内容，不得因此退化为招股书缩略版。 ");
  if (!dossier.technicalArtifacts?.length) warnings.push("未取得可结构化的论文、测评、专利或开源材料。 ");
  if (!dossier.coverage?.independentBenchmarkCount) warnings.push("未取得独立公开测评，不得把公司性能口径写成已独立验证。 ");
  if (claimCoverageRatio < 0.4) warnings.push("重大主张外部证据覆盖不足四成，仅限制高风险确定结论；不影响单一来源的普通补充内容进入正文。 ");
  else if (claimCoverageRatio < 0.6) warnings.push("重大主张证据覆盖不足六成，高风险结论置信度应下调；普通外部补充不受影响。 ");
  if (!["bear", "base", "bull"].every((scenario) => scenarios.has(scenario))) warnings.push("结构化尽调缺少完整估值情景，报告不得填充伪精确估值。 ");
  if (!Array.isArray(dossier.unresolvedQuestions)) warnings.push("结构化尽调缺少待核验问题，报告应根据证据缺口补列。 ");
  if (Number(dossier.version || 0) >= 2 && !dossier.facts?.length) warnings.push("未形成可逐字落页的财务事实账本，财务数字只能按原页复核后引用。 ");
  if (factDiagnostics.length) warnings.push(`财务事实账本拒绝了 ${factDiagnostics.length} 项未落页或不可计算事实。 `);
  if (conflictedRelations.length) warnings.push(`财务事实账本存在 ${conflictedRelations.length} 项勾稽冲突，相关指标不得自动修复或作为确定结论。 `);
  return warnings.map((item) => item.trim());
}

function hasMarkdownLabel(text, label) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`${escaped}\\s*[：:]`, "u").test(normalizeLabelMarkup(text));
}

function hasMarkdownLabelValue(text, label, valuePattern) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`${escaped}\\s*[：:]\\s*${valuePattern}`, "u").test(normalizeLabelMarkup(text));
}

function normalizeLabelMarkup(value = "") {
  return String(value || "").replace(/[\*_`『』「」]/gu, "");
}

function readReferenceSection(text) {
  const document = parseProspectusMarkdownDocument(text);
  const heading = document.headings.find((item) => item.level === 1 && ["参考来源", "待核验参考"].includes(item.title.trim()));
  if (!heading) return { present: false, body: "" };
  return { present: true, body: document.lines.slice(heading.bodyStartLine, heading.endLine).join("\n") };
}

function looksTruncated(text) {
  const tail = text.trim().split("\n").map((line) => line.trim()).filter(Boolean).pop() || "";
  if (/https?:\/\/[^\s)）]+$/i.test(tail)) return false;
  return /[,，;；:：、]$/u.test(tail) || /(?:因为|由于|包括|例如|以及|并且|但是|同时|如果|通过)$/u.test(tail);
}

function fail(reason, payload = {}) {
  return {
    ok: false,
    reason,
    presentSections: payload.presentSections || [],
    missingSections: payload.missingSections || [],
    pageReferenceCount: payload.pageReferenceCount || 0,
    repairFindings: payload.repairFindings || [],
    findings: payload.findings || [],
    depth: payload.depth || null,
    valuationScenarios: payload.valuationScenarios || null,
    warnings: (payload.findings || []).filter((item) => item.severity === "warning").map((item) => item.reason)
  };
}

function classifyDepthFinding(reason = "") {
  if (/栏目过薄/u.test(reason)) return finding("deep_section_thin", reason, "warning");
  if (/输入页覆盖不足/u.test(reason)) return finding("deep_input_coverage_low", reason, "warning");
  if (/缺少四个主题模块/u.test(reason)) return finding("deep_modules_missing", reason, "warning");
  return finding("deep_report_incomplete", reason, "warning");
}

function finding(code, reason, severity = "repairable", blockingAfterRepair = false, repairFindings = []) {
  return { code, reason, severity, blockingAfterRepair, repairFindings };
}

module.exports = {
  PROSPECTUS_ANALYSIS_SECTIONS,
  FUNDAMENTAL_STANCES,
  REQUIRED_DUE_DILIGENCE_SUBSECTIONS,
  buildProspectusDossierWarnings: buildDossierWarnings,
  inspectProspectusAnalysisQuality,
  inspectProspectusResearchDossier: inspectResearchDossier
};
