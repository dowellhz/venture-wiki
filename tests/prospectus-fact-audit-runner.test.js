"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { auditPassingProspectusReport } = require("../industry-prospectus/prospectus-fact-audit-runner.js");

test("prospectus fact audit runner skips only a fatally incomplete report", async () => {
  let calls = 0;
  const result = await auditPassingProspectusReport({
    analysisService: { auditProspectusAnalysis: async () => { calls += 1; return { ok: true }; } },
    quality: { ok: false }
  });

  assert.equal(result, null);
  assert.equal(calls, 0);
});

test("prospectus fact audit runner preserves a structured fail-closed finding", async () => {
  const result = await auditPassingProspectusReport({
    analysisService: {},
    analysisReport: `# 结论\n\n${"可审核正文。".repeat(260)}`,
    quality: { ok: true }
  });

  assert.equal(result.ok, false);
  assert.equal(result.blockingFindings[0].code, "fact_audit_unavailable");
  assert.match(result.blockingFindings[0].problem, /未配置/u);
});

test("prospectus fact audit runner forwards targeted findings to the AI audit", async () => {
  let request = null;
  const audit = { ok: true, findings: [], blockingFindings: [] };
  const result = await auditPassingProspectusReport({
    analysisService: {
      auditProspectusAnalysis: async (input) => { request = input; return { ok: true, audit }; }
    },
    parsed: { metadata: { companyName: "星辰天合" } },
    analysisReport: `# 结论\n\n${"完整事实正文。".repeat(180)}`,
    researchDossier: { version: 1 },
    quality: { ok: true },
    targetFindings: [{ code: "valuation_scenarios_incomplete" }]
  });

  assert.equal(result, audit);
  assert.equal(request.metadata.companyName, "星辰天合");
  assert.equal(request.targetFindings[0].code, "valuation_scenarios_incomplete");
});

test("prospectus fact audit still runs for nonfatal presentation gaps", async () => {
  let calls = 0;
  const audit = { ok: true, findings: [], blockingFindings: [] };
  const result = await auditPassingProspectusReport({
    analysisService: { auditProspectusAnalysis: async () => { calls += 1; return { ok: true, audit }; } },
    parsed: { metadata: {} },
    analysisReport: `# 结论\n\n${"正文包含可核验事实。".repeat(180)}`,
    quality: { ok: false, reason: "缺少核心矛盾" }
  });

  assert.equal(result, audit);
  assert.equal(calls, 1);
});
