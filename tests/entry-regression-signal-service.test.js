"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  autoRepairEntryRegression,
  buildEntryRegressionMetrics,
  evaluateEntryRegression
} = require("../entry/entry-regression-signal-service.js");
const { applyCandidate } = require("../quality/wiki-lint-apply-engine.js");
const { createCitationEvidenceService } = require("../quality/citation-evidence-service.js");

test("entry regression detects and repairs lost company narrative and core sections", () => {
  const previous = {
    type: "公司",
    summary: "原有摘要",
    companyIntro: "原有公司介绍",
    sections: { CEO: "张三", 公司定位: "企业知识管理平台" },
    sourceIds: ["s1"]
  };
  const next = {
    type: "公司",
    summary: "",
    companyIntro: "暂无资料。",
    sections: { CEO: "", 公司定位: "" },
    sourceIds: ["s1"]
  };

  const initial = evaluateEntryRegression({ previous, next });
  assert.equal(initial.blocking, true);
  assert.deepEqual(
    initial.signals.find((signal) => signal.kind === "core_section_loss").fields,
    ["公司定位", "CEO"]
  );

  const repaired = autoRepairEntryRegression({ previous, next, report: initial });
  assert.equal(repaired.report.blocking, false);
  assert.equal(next.summary, "原有摘要");
  assert.equal(next.companyIntro, "原有公司介绍");
  assert.equal(next.sections.CEO, "张三");
  assert.equal(next.sections.公司定位, "企业知识管理平台");
});

test("entry regression retains source provenance but leaves citation collapse blocking", () => {
  const citations = Object.fromEntries(Array.from({ length: 6 }, (_, index) => [
    `c${index}`,
    { id: `c${index}`, sourceId: `s${index}` }
  ]));
  const previous = {
    type: "行业",
    summary: "完整报告".repeat(300),
    citations,
    sourceIds: ["s1", "s2", "s3", "s4"]
  };
  const next = {
    type: "行业",
    summary: "完整报告".repeat(300),
    citations: { c0: citations.c0 },
    sourceIds: ["s4"]
  };

  const repaired = autoRepairEntryRegression({ previous, next });
  assert.deepEqual(next.sourceIds, ["s1", "s2", "s3", "s4"]);
  assert.equal(repaired.report.signals.some((signal) => signal.kind === "source_collapse"), false);
  assert.equal(repaired.report.signals.some((signal) => signal.kind === "citation_collapse"), true);
  assert.equal(repaired.report.blocking, true);
});

test("entry regression metrics ignore placeholder core sections", () => {
  const metrics = buildEntryRegressionMetrics({
    type: "公司",
    summary: "摘要",
    sections: { CEO: "暂无可确认信息。", 公司定位: "知识平台" },
    citations: { c1: {} },
    sourceIds: ["s1", "s1", ""]
  });

  assert.deepEqual(metrics.substantiveCoreSections, ["公司定位"]);
  assert.equal(metrics.citationCount, 1);
  assert.equal(metrics.sourceCount, 1);
});

test("Wiki Lint citation rebuild restores the entry when citations collapse", () => {
  const citations = Object.fromEntries(Array.from({ length: 4 }, (_, index) => [
    `c${index + 1}`,
    { id: `c${index + 1}`, sourceId: "s1", target: "summary", quote: `旧证据${index + 1}` }
  ]));
  const entry = {
    id: "entry_1",
    title: "测试公司",
    summary: "来源不包含这项新事实。",
    sourceIds: ["s1"],
    citations
  };
  const state = {
    entries: [entry],
    sources: [{ id: "s1", parsedText: "完全无关的材料。" }]
  };

  assert.throws(() => applyCandidate(
    state,
    { targetType: "entry", targetId: "entry_1" },
    { kind: "rebuild_citations" },
    { citationEvidenceService: createCitationEvidenceService() }
  ), /content regression/);
  assert.deepEqual(entry.citations, citations);
});
