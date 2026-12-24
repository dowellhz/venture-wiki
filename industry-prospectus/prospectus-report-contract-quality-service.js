"use strict";

const {
  PROSPECTUS_REPORT_SECTIONS,
  PROSPECTUS_STRUCTURED_BLOCKS,
  matchProspectusSection,
  matchProspectusStructuredBlock
} = require("./prospectus-report-contract.js");
const { parseProspectusMarkdownDocument } = require("./prospectus-markdown-document-service.js");

function inspectProspectusReportContract(markdown = "") {
  const document = parseProspectusMarkdownDocument(markdown);
  const sectionHeadings = new Map();
  for (const heading of document.headings.filter((item) => item.level === 1)) {
    const definition = matchProspectusSection(heading.title);
    if (definition && !sectionHeadings.has(definition.key)) sectionHeadings.set(definition.key, heading);
  }

  const missingSections = PROSPECTUS_REPORT_SECTIONS.filter((item) => !sectionHeadings.has(item.key));
  const presentSections = PROSPECTUS_REPORT_SECTIONS.filter((item) => sectionHeadings.has(item.key));
  const presentBlocks = [];
  const missingBlocks = [];
  for (const definition of PROSPECTUS_STRUCTURED_BLOCKS) {
    const parent = sectionHeadings.get(definition.parentKey);
    const present = parent && document.headings.some((heading) => (
      heading.level >= 2
      && heading.startLine > parent.startLine
      && heading.startLine < parent.endLine
      && matchProspectusStructuredBlock(heading.title)?.key === definition.key
    ));
    (present ? presentBlocks : missingBlocks).push(definition);
  }
  const findings = [
    ...missingSections.map(buildMissingSectionFinding),
    ...missingBlocks.map(buildMissingBlockFinding)
  ];
  return {
    ok: findings.length === 0,
    presentSections: presentSections.map((item) => item.title),
    missingSections: missingSections.map((item) => item.title),
    presentBlocks: presentBlocks.map((item) => item.title),
    missingBlocks: missingBlocks.map((item) => item.title),
    repairFindings: findings
  };
}

function buildMissingSectionFinding(definition) {
  return {
    code: `missing_section:${definition.key}`,
    category: "report_contract",
    severity: "repairable",
    targetKey: definition.key,
    reportMatch: "",
    reportClaim: definition.title,
    problem: `缺少核心栏目：${definition.title}`,
    requiredCorrection: `恢复一级栏目「${definition.title}」并保留相应分析正文`
  };
}

function buildMissingBlockFinding(definition) {
  return {
    code: `missing_structured_block:${definition.key}`,
    category: "report_contract",
    severity: "repairable",
    targetKey: definition.key,
    reportMatch: "",
    reportClaim: definition.title,
    problem: `缺少尽调栏目：${definition.title}`,
    requiredCorrection: `从 researchDossier.${definition.sourceField} 装配二级栏目「${definition.title}」`
  };
}

module.exports = {
  inspectProspectusReportContract
};
