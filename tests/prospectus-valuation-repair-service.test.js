"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createProspectusValuationRepairService } = require("../industry-prospectus/prospectus-valuation-repair-service.js");
const { inspectProspectusValuationScenarios } = require("../industry-prospectus/prospectus-valuation-scenario-quality-service.js");
const { buildValidProspectusReport, buildValidResearchDossier } = require("./helpers/industry-prospectus-fixtures.js");

const GENERATION = {
  depthProfile: "deep",
  moduleCount: 4,
  uniqueEvidencePageCount: 40,
  expectedMinimumEvidencePages: 40
};

test("published valuation repair updates one entry version without rerunning PDF research", async () => {
  const validReport = buildDeepReport();
  const blankReport = blankValuationRows(validReport);
  const writes = { entries: [], prospectuses: [], audits: [], factAudits: [] };
  const dossier = buildValidResearchDossier();
  const prospectus = {
    id: "prospectus_1",
    companyName: "曦华科技",
    status: "published",
    data: { generation: GENERATION, metadata: { companyName: "曦华科技" } }
  };
  const service = createProspectusValuationRepairService({
    analysisService: {
      repairProspectusAnalysis: async (input) => {
        assert.equal(input.quality.repairFindings[0].code, "valuation_scenarios_incomplete");
        return { ok: true, report: validReport };
      }
    },
    factAuditService: {
      auditReport: async (input) => {
        writes.factAudits.push(input);
        return { ok: true, audit: { ok: true, blockingFindings: [], checked: ["valuation_scenarios_incomplete"] } };
      }
    },
    entryStore: {
      readEntryById: async () => ({ id: "entry_1", companyIntro: blankReport, researchPlan: { generation: GENERATION } })
    },
    prospectusStore: {
      readProspectusById: async () => prospectus,
      readProspectusResearchBundle: async () => dossier,
      upsertProspectus: async (value) => { writes.prospectuses.push(value); return { ok: true }; }
    },
    entryVersionService: {
      updateEntry: async (value) => { writes.entries.push(value); return { ok: true }; }
    },
    appendAuditEvent: async (type, detail) => writes.audits.push({ type, detail }),
    now: () => "2026-07-22T10:00:00.000Z"
  });

  const result = await service.repairPublishedValuation({ entryId: "entry_1", prospectusId: "prospectus_1", apply: true });

  assert.equal(result.ok, true);
  assert.equal(result.applied, true);
  assert.equal(writes.entries.length, 1);
  assert.equal(inspectProspectusValuationScenarios(writes.entries[0].patch.companyIntro).ok, true);
  assert.match(writes.entries[0].patch.companyIntro, /3\.46亿元 × 1\.5x = 5\.19亿元（程序计算）/u);
  assert.match(writes.entries[0].reason, /补全 Bear\/Base\/Bull/u);
  assert.equal(writes.prospectuses[0].data.valuationRepair.method, "targeted_structured_repair");
  assert.equal(writes.factAudits[0].targetFindings[0].code, "valuation_scenarios_incomplete");
  assert.equal(writes.audits[0].type, "industry.prospectus.valuation_repaired");
});

test("published valuation repair dry-run returns repaired report without writes", async () => {
  const validReport = buildDeepReport();
  let writes = 0;
  const service = createProspectusValuationRepairService({
    analysisService: { repairProspectusAnalysis: async () => ({ ok: true, report: validReport }) },
    factAuditService: { auditReport: async () => ({ ok: true, audit: { ok: true, blockingFindings: [] } }) },
    entryStore: { readEntryById: async () => ({ companyIntro: blankValuationRows(validReport), researchPlan: { generation: GENERATION } }) },
    prospectusStore: {
      readProspectusById: async () => ({ companyName: "曦华科技", data: { generation: GENERATION } }),
      readProspectusResearchBundle: async () => buildValidResearchDossier(),
      upsertProspectus: async () => { writes += 1; }
    },
    entryVersionService: { updateEntry: async () => { writes += 1; } }
  });

  const result = await service.repairPublishedValuation({ entryId: "entry_1", prospectusId: "prospectus_1" });

  assert.equal(result.ok, true);
  assert.equal(result.applied, false);
  assert.equal(inspectProspectusValuationScenarios(result.report).ok, true);
  assert.match(result.report, /3\.46亿元 × 3x = 10\.38亿元（程序计算）/u);
  assert.equal(writes, 0);
});

test("published valuation repair lets the canonical model close remaining scenario math without a second AI pass", async () => {
  const validReport = buildDeepReport();
  const intermediateReport = validReport.replace("3.46亿元 × 1.5x = 5.19亿元", "-");
  const repairInputs = [];
  const service = createProspectusValuationRepairService({
    analysisService: {
      repairProspectusAnalysis: async (input) => {
        repairInputs.push(input);
        return { ok: true, report: repairInputs.length === 1 ? intermediateReport : validReport };
      }
    },
    factAuditService: { auditReport: async () => ({ ok: true, audit: { ok: true, blockingFindings: [] } }) },
    entryStore: { readEntryById: async () => ({ companyIntro: blankValuationRows(validReport), researchPlan: { generation: GENERATION } }) },
    prospectusStore: {
      readProspectusById: async () => ({ companyName: "曦华科技", data: { generation: GENERATION } }),
      readProspectusResearchBundle: async () => buildValidResearchDossier()
    }
  });

  const result = await service.repairPublishedValuation({ entryId: "entry_1", prospectusId: "prospectus_1" });

  assert.equal(result.ok, true);
  assert.equal(repairInputs.length, 1);
  assert.equal(inspectProspectusValuationScenarios(result.report).ok, true);
  assert.match(result.report, /3\.46亿元 × 1\.5x = 5\.19亿元（程序计算）/u);
});

function buildDeepReport() {
  return buildValidProspectusReport().replace(/(^# .+$)/gmu, (heading) => `${heading}\n\n${"深度证据分析。".repeat(130)}`);
}

function blankValuationRows(report) {
  return report.replace(
    /\| Bear \| 3\.46亿元[\s\S]*?\| Bull \| 3\.46亿元[^\n]+/u,
    [
      "| Bear | - | - | - | - | - | 增长失速 |",
      "| Base | - | - | - | - | - | 增长延续 |",
      "| Bull | - | - | - | - | - | 技术与客户验证 |"
    ].join("\n")
  );
}
