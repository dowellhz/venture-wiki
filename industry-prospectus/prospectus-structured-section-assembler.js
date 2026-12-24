"use strict";

const { Result } = require("../shared/result.js");
const { singleLine } = require("../shared/document-analysis-utils.js");
const { VALUATION_BOUNDARY } = require("./prospectus-valuation-scenario-policy.js");
const { buildProspectusValuationScenarioTable } = require("./prospectus-valuation-table-builder.js");
const {
  PROSPECTUS_STRUCTURED_BLOCKS,
  matchProspectusSection,
  matchProspectusStructuredBlock
} = require("./prospectus-report-contract.js");
const { parseProspectusMarkdownDocument } = require("./prospectus-markdown-document-service.js");
const {
  buildCompanyTimelineMarkdown,
  buildIndustryResearchMarkdown
} = require("./prospectus-company-industry-research-service.js");

function assembleProspectusStructuredSections(markdown = "", { researchDossier = {} } = {}) {
  let report = String(markdown || "").trim();
  const insertedBlocks = [];
  const normalizedBlocks = [];
  const relocatedBlocks = [];
  const removedDuplicateBlocks = [];
  const findings = [];
  const warnings = [];

  for (const definition of PROSPECTUS_STRUCTURED_BLOCKS) {
    const document = parseProspectusMarkdownDocument(report);
    const parent = findParentHeading(document, definition.parentKey);
    if (!parent) {
      findings.push(buildMissingParentFinding(definition));
      continue;
    }
    const existing = findBlockHeading(document, definition.key, parent);
    if (existing) {
      const normalized = normalizeAndDedupeBlock(document, definition, existing);
      report = normalized.report;
      if (normalized.normalized) normalizedBlocks.push(definition.key);
      if (normalized.removedDuplicates) removedDuplicateBlocks.push(definition.key);
      continue;
    }
    const misplaced = findBlockHeadings(document, definition.key)[0];
    if (misplaced) {
      const relocated = relocateStructuredBlock(document, definition, misplaced);
      report = relocated.report;
      relocatedBlocks.push(definition.key);
      if (relocated.removedDuplicates) removedDuplicateBlocks.push(definition.key);
      continue;
    }
    const built = buildStructuredBlock(definition.key, researchDossier);
    if (!built.ok) {
      findings.push(buildUnbuildableFinding(definition, built.error));
      continue;
    }
    warnings.push(...(built.warnings || []));
    const insertion = [`${"#".repeat(definition.level)} ${definition.title}`, "", built.markdown.trim()];
    document.lines.splice(parent.endLine, 0, "", ...insertion, "");
    report = document.lines.join("\n").replaceAll("\n\n\n", "\n\n").trim();
    insertedBlocks.push(definition.key);
  }

  return {
    report,
    insertedBlocks,
    normalizedBlocks,
    relocatedBlocks,
    removedDuplicateBlocks,
    findings,
    warnings: Array.from(new Set(warnings)),
    changed: insertedBlocks.length > 0
      || normalizedBlocks.length > 0
      || relocatedBlocks.length > 0
      || removedDuplicateBlocks.length > 0
  };
}

function findParentHeading(document, parentKey) {
  return document.headings.find((heading) => heading.level === 1 && matchProspectusSection(heading.title)?.key === parentKey) || null;
}

function findBlockHeading(document, blockKey, parent) {
  return findBlockHeadings(document, blockKey).find((heading) => (
    heading.level >= 2
    && heading.startLine > parent.startLine
    && heading.startLine < parent.endLine
  )) || null;
}

function findBlockHeadings(document, blockKey) {
  return document.headings.filter((heading) => (
    heading.level >= 2
    && matchProspectusStructuredBlock(heading.title)?.key === blockKey
  ));
}

function normalizeAndDedupeBlock(document, definition, existing) {
  const canonicalLine = `${"#".repeat(definition.level)} ${definition.title}`;
  const duplicates = findBlockHeadings(document, definition.key).filter((heading) => heading.startLine !== existing.startLine);
  const lines = document.lines.slice();
  for (const duplicate of duplicates.sort((left, right) => right.startLine - left.startLine)) {
    lines.splice(duplicate.startLine, duplicate.endLine - duplicate.startLine);
  }
  const existingLine = adjustedLineAfterRemovals(existing.startLine, duplicates);
  const normalized = lines[existingLine] !== canonicalLine;
  lines[existingLine] = canonicalLine;
  return {
    report: normalizeReportLines(lines),
    normalized,
    removedDuplicates: duplicates.length > 0
  };
}

function relocateStructuredBlock(document, definition, source) {
  const allBlocks = findBlockHeadings(document, definition.key);
  const sourceLines = document.lines.slice(source.startLine, source.endLine);
  sourceLines[0] = `${"#".repeat(definition.level)} ${definition.title}`;
  const lines = document.lines.slice();
  for (const block of allBlocks.sort((left, right) => right.startLine - left.startLine)) {
    lines.splice(block.startLine, block.endLine - block.startLine);
  }
  const withoutBlocks = parseProspectusMarkdownDocument(normalizeReportLines(lines));
  const parent = findParentHeading(withoutBlocks, definition.parentKey);
  if (!parent) return { report: document.source.trim(), removedDuplicates: false };
  withoutBlocks.lines.splice(parent.endLine, 0, "", ...sourceLines, "");
  return {
    report: normalizeReportLines(withoutBlocks.lines),
    removedDuplicates: allBlocks.length > 1
  };
}

function adjustedLineAfterRemovals(line, removedHeadings) {
  return removedHeadings.reduce((current, heading) => (
    heading.startLine < line ? current - (heading.endLine - heading.startLine) : current
  ), line);
}

function normalizeReportLines(lines) {
  return lines.join("\n").replace(/\n{3,}/gu, "\n\n").trim();
}

function buildStructuredBlock(key, dossier) {
  if (key === "company_timeline") return Result.ok({ markdown: buildCompanyTimelineMarkdown(dossier.companyTimeline) });
  if (key === "product_revenue_map") return Result.ok({ markdown: buildProductMap(dossier.productMap) });
  if (key === "industry_research") return Result.ok({ markdown: buildIndustryResearchMarkdown(dossier.industryResearch) });
  if (key === "technology_evidence") return Result.ok({ markdown: buildTechnologyEvidence(dossier) });
  if (key === "peer_matrix") return Result.ok({ markdown: buildPeerMatrix(dossier.peerMatrix) });
  if (key === "evidence_gaps") return Result.ok({ markdown: buildEvidenceGaps(dossier) });
  if (key === "valuation_scenarios") return buildValuationScenarios(dossier);
  return Result.fail(`未知招股书结构化区块：${key}`);
}

function buildProductMap(values = []) {
  const rows = (Array.isArray(values) ? values : []).map((item) => [
    item.product,
    joinValues(item.components),
    item.proprietaryBoundary,
    item.revenueLink,
    item.customerProof,
    item.unresolved
  ]);
  if (!rows.length) rows.push(["未形成可核验产品映射", "待核验", "待核验", "待核验", "待核验", "结构化档案未取得足够证据"]);
  return markdownTable(["产品", "组件", "自研/开源/采购边界", "收入映射", "客户证明", "待核验"], rows);
}

function buildTechnologyEvidence(dossier = {}) {
  const artifacts = Array.isArray(dossier.technicalArtifacts) ? dossier.technicalArtifacts : [];
  const evidenceById = new Map((dossier.evidence || []).map((item) => [item.id, item]));
  const rows = artifacts.map((item) => {
    const evidence = evidenceById.get(item.evidenceId) || {};
    return [
      item.title || item.name || "未命名技术材料",
      item.artifactType || item.type || evidence.evidenceType,
      item.relevance || item.relationship || "待核验",
      evidence.sourceTier || item.sourceTier || "待核验",
      item.reproducibility || evidence.independence || "待核验",
      item.limitation || evidence.limitation || "不能自动等同于商业产品性能"
    ];
  });
  if (!rows.length) {
    rows.push(["未取得独立技术材料", "证据缺口", "尚不能验证产品技术壁垒", "未取得", "不可复现", "不得把公司口径写成独立验证"]);
  }
  return markdownTable(["材料", "类型", "与产品关系", "来源等级", "可复现性", "局限"], rows);
}

function buildPeerMatrix(values = []) {
  const rows = (Array.isArray(values) ? values : []).map((item) => [
    item.name,
    relationshipLabel(item.relationship),
    item.productScope,
    item.technicalComparison,
    item.commercialComparison,
    item.valuationSnapshot,
    joinValues(item.evidenceIds)
  ]);
  if (!rows.length) rows.push(["未取得可核验同行", "证据缺口", "待核验", "待核验", "待核验", "待核验", "无"]);
  return markdownTable(["同行/替代方案", "关系", "产品范围", "技术比较", "商业比较", "估值快照", "证据编号"], rows);
}

function buildValuationScenarios(dossier = {}) {
  const built = buildProspectusValuationScenarioTable(dossier);
  if (!built.ok) return Result.fail(built.error || "结构化估值情景不可计算");
  return Result.ok({ markdown: `${VALUATION_BOUNDARY}\n\n${built.table}` });
}

function buildEvidenceGaps(dossier = {}) {
  const questions = Array.isArray(dossier.unresolvedQuestions) ? dossier.unresolvedQuestions : [];
  const rows = questions.map((item) => [
    item.question,
    item.searchCoverage,
    item.investmentImpact,
    item.requiredEvidence
  ]);
  if (!rows.length) rows.push(["未形成结构化待核验问题", "现有检索未形成可归因结果", "降低整体判断置信度", "补充权威来源或公司披露"]);
  const limitations = (dossier.coverage?.limitations || []).map((item) => `- ${singleLine(item)}`).filter((item) => item !== "- ");
  return [
    markdownTable(["待核验问题", "已检索范围", "投资影响", "所需证据"], rows),
    limitations.length ? `证据覆盖限制：\n\n${limitations.join("\n")}` : "证据覆盖限制：以结构化档案和正文披露为准。"
  ].join("\n\n");
}

function markdownTable(headers, rows) {
  const header = `| ${headers.map(escapeCell).join(" | ")} |`;
  const divider = `| ${headers.map(() => ":---").join(" | ")} |`;
  const body = rows.map((row) => `| ${headers.map((_, index) => escapeCell(row[index] || "待核验")).join(" | ")} |`);
  return [header, divider, ...body].join("\n");
}

function escapeCell(value) {
  return singleLine(value).replaceAll("|", "／") || "待核验";
}

function joinValues(value) {
  return (Array.isArray(value) ? value : [value]).map(singleLine).filter(Boolean).join("；");
}

function relationshipLabel(value) {
  return {
    direct: "直接同行",
    substitute: "替代技术",
    customer_build: "客户自建"
  }[singleLine(value).toLowerCase()] || singleLine(value) || "待核验";
}

function buildMissingParentFinding(definition) {
  return {
    code: `missing_parent_section:${definition.parentKey}`,
    category: "report_contract",
    severity: "repairable",
    targetKey: definition.parentKey,
    reportMatch: "",
    problem: `缺少「${definition.title}」的父栏目`,
    requiredCorrection: `先恢复父栏目 ${definition.parentKey}，再装配 ${definition.title}`
  };
}

function buildUnbuildableFinding(definition, reason) {
  return {
    code: `structured_block_unbuildable:${definition.key}`,
    category: "report_contract",
    severity: "repairable",
    targetKey: definition.key,
    reportMatch: "",
    problem: `${definition.title}无法从结构化档案确定性装配：${singleLine(reason)}`,
    requiredCorrection: `补齐 ${definition.sourceField} 的可计算输入后装配 ${definition.title}`
  };
}

module.exports = {
  assembleProspectusStructuredSections,
  buildEvidenceGaps,
  buildPeerMatrix,
  buildProductMap,
  buildTechnologyEvidence
};
