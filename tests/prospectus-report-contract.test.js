"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildValidProspectusReport,
  buildValidResearchDossier
} = require("./helpers/industry-prospectus-fixtures.js");
const { assembleProspectusStructuredSections } = require("../industry-prospectus/prospectus-structured-section-assembler.js");
const { inspectProspectusReportContract } = require("../industry-prospectus/prospectus-report-contract-quality-service.js");
const { inspectProspectusAnalysisQuality } = require("../industry-prospectus/prospectus-analysis-quality-service.js");
const {
  prepareProspectusAnalysisEvidence,
  prepareProspectusAnalysisReport
} = require("../industry-prospectus/prospectus-report-contract-service.js");
const { decideProspectusQuality } = require("../industry-prospectus/prospectus-quality-decision-service.js");

test("prospectus report contract accepts explicit aliases without heading regex", () => {
  const report = buildValidProspectusReport()
    .replace("## 产品与收入映射", "## 产品与收入映射（关键表格与计算）")
    .replace("## Bear/Base/Bull 估值情景", "## Bear / Base / Bull 估值情景")
    .replace("## 证据缺口与待核验", "## 待核验事项（证据缺口）");

  const contract = inspectProspectusReportContract(report);

  assert.equal(contract.ok, true);
  assert.deepEqual(contract.missingSections, []);
  assert.deepEqual(contract.missingBlocks, []);
});

test("prospectus structured assembler normalizes aliases and inserts dossier-backed blocks", () => {
  const report = buildValidProspectusReport()
    .replace("## 产品与收入映射", "## 产品与收入映射（关键表格与计算）")
    .replace("## 同行与替代方案矩阵", "")
    .replace("## Bear/Base/Bull 估值情景", "")
    .replace("## 证据缺口与待核验", "## 待核验事项（证据缺口）");
  const dossier = buildValidResearchDossier();
  dossier.claims.push({
    id: "claim_revenue_anchor",
    category: "financial",
    statement: "2025年收入为3.46亿元",
    grounding: { page: 9, quote: "2025年收入为3.46亿元" },
    prospectusPages: [9]
  });

  const assembled = assembleProspectusStructuredSections(report, { researchDossier: dossier });
  const repeated = assembleProspectusStructuredSections(assembled.report, { researchDossier: dossier });

  assert.equal(assembled.changed, true);
  assert.deepEqual(assembled.findings, []);
  assert.deepEqual(assembled.normalizedBlocks.sort(), ["evidence_gaps", "product_revenue_map"]);
  assert.deepEqual(assembled.insertedBlocks.sort(), ["peer_matrix", "valuation_scenarios"]);
  assert.match(assembled.report, /## 产品与收入映射\n/u);
  assert.match(assembled.report, /## 同行与替代方案矩阵\n/u);
  assert.match(assembled.report, /\| 同行\/替代方案 \| 关系 \|/u);
  assert.match(assembled.report, /## Bear\/Base\/Bull 估值情景\n/u);
  assert.match(assembled.report, /系统情景假设（非事实）/u);
  assert.match(assembled.report, /## 证据缺口与待核验\n/u);
  assert.equal(inspectProspectusReportContract(assembled.report).ok, true);
  assert.equal(repeated.changed, false);
  assert.equal(repeated.report, assembled.report);
});

test("prospectus report contract emits executable findings for structural repair", () => {
  const report = buildValidProspectusReport().replace("## 同行与替代方案矩阵", "");

  const contract = inspectProspectusReportContract(report);

  assert.equal(contract.ok, false);
  assert.deepEqual(contract.missingBlocks, ["同行与替代方案矩阵"]);
  assert.equal(contract.repairFindings.length, 1);
  assert.equal(contract.repairFindings[0].code, "missing_structured_block:peer_matrix");
  assert.equal(contract.repairFindings[0].severity, "repairable");
  assert.equal(contract.repairFindings[0].targetKey, "peer_matrix");
});

test("prospectus analysis quality forwards contract findings to remediation", () => {
  const report = buildValidProspectusReport().replace("## 技术证据矩阵", "");

  const quality = inspectProspectusAnalysisQuality(report, {
    researchDossier: buildValidResearchDossier()
  });

  assert.equal(quality.ok, false);
  assert.match(quality.reason, /技术证据矩阵/u);
  assert.equal(quality.repairFindings[0].code, "missing_structured_block:technology_evidence");
});

test("missing external reference section is non-blocking when no external source was obtained", () => {
  const report = buildValidProspectusReport().split("\n\n# 参考来源")[0];
  const quality = inspectProspectusAnalysisQuality(report, {
    researchDossier: { ...buildValidResearchDossier(), generation: { inputSourceCount: 0 } },
    generation: { inputSourceCount: 0 }
  });
  const decision = decideProspectusQuality({
    report,
    quality,
    factAudit: { ok: true, findings: [], blockingFindings: [] },
    repairExhausted: true
  });

  assert.equal(quality.findings.find((item) => item.code === "reference_section_missing").severity, "warning");
  assert.equal(decision.approvalBlocked, false);
  assert.equal(decision.severity, "warning");
});

test("prepared analysis evidence carries the actual external source count into quality policy", () => {
  const evidence = prepareProspectusAnalysisEvidence({
    report: buildValidProspectusReport(),
    externalSources: [{ title: "监管来源", url: "https://example.com/regulator" }],
    sources: [{ title: "论文来源", url: "https://example.com/paper" }]
  });

  assert.equal(evidence.generation.inputSourceCount, 2);
});

test("prospectus quality reports all independent gaps instead of hiding them behind the first failure", () => {
  const report = buildValidProspectusReport()
    .replace("基本面判断：谨慎", "基本面判断：公司增长较快，评级为谨慎观察")
    .replaceAll(/\| (Bear|Base|Bull) \| 3\.46亿元 \| ([^|]+) \| ([^|]+) \| [^|]+ \| [^|]+ \|/gu, "| $1 | 3.46亿元 | $2 | $3 | 待定 | 待定 |");
  const quality = inspectProspectusAnalysisQuality(report, {
    generation: { depthProfile: "deep", moduleCount: 4, uniqueEvidencePageCount: 40, expectedMinimumEvidencePages: 40 }
  });

  assert.equal(quality.ok, false);
  assert.equal(quality.findings.some((item) => item.code === "stance_noncanonical"), true);
  assert.equal(quality.findings.some((item) => item.code === "valuation_scenarios_incomplete"), true);
});

test("prospectus preparation canonicalizes an explicit stance and completes valuation math", () => {
  const report = buildValidProspectusReport()
    .replace("基本面判断：谨慎", "**基本面判断**：公司增长较快，基本面评级为“谨慎观察”")
    .replaceAll(/\| (Bear|Base|Bull) \| 3\.46亿元 \| ([^|]+) \| ([^|]+) \| [^|]+ \| [^|]+ \|/gu, "| $1 | 3.46亿元 | $2 | $3 | 待定 | 待定 |");

  const prepared = prepareProspectusAnalysisReport({ report });

  assert.match(prepared.report, /\*\*基本面判断\*\*：谨慎。/u);
  assert.match(prepared.report, /3\.46亿元 × 3x = 10\.38亿元/u);
  assert.equal(prepared.contractAssembly.normalizedStance, true);
  assert.equal(prepared.contractAssembly.normalizedValuation, true);
});

test("prospectus structured assembler relocates an existing valuation block instead of rebuilding it", () => {
  const source = buildValidProspectusReport();
  const blockStart = source.indexOf("## Bear/Base/Bull 估值情景");
  const blockEnd = source.indexOf("\n\n招股书事实：Page 9", blockStart);
  const valuationBlock = source.slice(blockStart, blockEnd);
  const misplaced = source
    .slice(0, blockStart)
    .concat(source.slice(blockEnd))
    .replace("# 未来展望、催化剂与待核验事项", `# 未来展望、催化剂与待核验事项\n\n${valuationBlock}`);

  const assembled = assembleProspectusStructuredSections(misplaced, { researchDossier: {} });
  const repeated = assembleProspectusStructuredSections(assembled.report, { researchDossier: {} });
  const ownershipStart = assembled.report.indexOf("# 股权结构、历史融资与上市前估值");
  const ipoStart = assembled.report.indexOf("# IPO安排、募资用途与上市架构");
  const valuationStart = assembled.report.indexOf("## Bear/Base/Bull 估值情景");
  const outlookStart = assembled.report.indexOf("# 未来展望、催化剂与待核验事项");

  assert.deepEqual(assembled.findings, []);
  assert.deepEqual(assembled.relocatedBlocks, ["valuation_scenarios"]);
  assert.equal(valuationStart > ownershipStart && valuationStart < ipoStart, true);
  assert.equal(valuationStart < outlookStart, true);
  assert.equal(assembled.report.match(/## Bear\/Base\/Bull 估值情景/gu)?.length, 1);
  assert.equal(inspectProspectusReportContract(assembled.report).ok, true);
  assert.equal(repeated.changed, false);
  assert.equal(repeated.report, assembled.report);
});
