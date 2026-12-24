"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  normalizeFinancingReportInsightQuality
} = require("../financing-analysis/financing-report-insight-quality.js");

test("financing report insight quality requests non-blocking enhancement for thin analysis", () => {
  const quality = normalizeFinancingReportInsightQuality({
    insightCount: 1,
    novelty: 2,
    reasoningCompleteness: 2.5,
    investmentRelevance: 4,
    crossEventSynthesis: 2,
    falsifiability: 1.5,
    overall: 2.4,
    warnings: [" 证伪条件不足 "]
  }, { eventCount: 6 });

  assert.equal(quality.available, true);
  assert.equal(quality.needsEnhancement, true);
  assert.equal(quality.overall, 2.4);
  assert.match(quality.warnings.join(" "), /至少 3 条/);
});

test("financing report insight quality accepts strong analysis without enhancement", () => {
  const quality = normalizeFinancingReportInsightQuality({
    insightCount: 4,
    novelty: 4,
    reasoningCompleteness: 4,
    investmentRelevance: 5,
    crossEventSynthesis: 4,
    falsifiability: 4,
    strengths: ["跨事件推理完整"]
  }, { eventCount: 8 });

  assert.equal(quality.needsEnhancement, false);
  assert.equal(quality.overall, 4.2);
  assert.deepEqual(quality.warnings, []);
});
