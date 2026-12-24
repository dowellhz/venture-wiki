"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildSupplementalMaterialTrace,
  inspectSupplementalMaterialAnalysis
} = require("../meeting-prep/meeting-prep-material-analysis-service.js");

test("meeting prep material analysis requires visible sourced claims for a long PDF", () => {
  const trace = buildSupplementalMaterialTrace([{
    id: "pdf-1",
    filename: "Copula BP.pdf",
    text: "商业计划数据。".repeat(1000),
    sourceType: "user_document",
    engine: "pdf-text"
  }]);
  const quality = inspectSupplementalMaterialAnalysis({
    researchTrace: { supplementalMaterials: trace },
    sections: { materialAnalysis: {} },
    claims: []
  });

  assert.equal(trace[0].textChars > 5000, true);
  assert.equal(quality.ok, false);
  assert.equal(quality.requiredClaimCount, 5);
  assert.deepEqual(quality.findings.map((item) => item.code), [
    "supplemental_material_analysis_missing",
    "supplemental_material_claims_missing"
  ]);
});

test("meeting prep material analysis accepts a structured and traceable PDF review", () => {
  const trace = buildSupplementalMaterialTrace([{
    id: "pdf-1",
    filename: "Copula BP.pdf",
    text: "商业计划数据。".repeat(1000)
  }]);
  const claims = Array.from({ length: 5 }, (_, index) => ({
    text: `材料陈述 ${index + 1}`,
    sourceIds: ["pdf-1"]
  }));
  const quality = inspectSupplementalMaterialAnalysis({
    researchTrace: { supplementalMaterials: trace },
    sections: {
      materialAnalysis: {
        documents: [{
          filename: "Copula BP.pdf",
          summary: "团队、产品、客户进展、融资和财务预测的结构化分析。",
          keyClaims: claims.map((claim) => claim.text),
          keyMetrics: ["种子轮 300 万美元", "收入预测 1000 万元"],
          assumptions: ["客户转化节奏待验证"],
          verificationItems: ["团队履历缺少公开来源"],
          questions: ["收入预测对应哪些已签订单？"]
        }]
      }
    },
    claims
  });

  assert.equal(quality.ok, true);
  assert.deepEqual(quality.findings, []);
});
