"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createCommandEvaluationSuite, normalizeKnownEvaluationReport } = require("../evaluation/model-evaluation-command-suite.js");
const { createCompanyProfileModelEvaluationSuite } = require("../evaluation/company-profile-model-evaluation-suite.js");
const { renderModelEvaluationReport } = require("../evaluation/model-evaluation-report.js");
const { runModelEvaluationWorkbench } = require("../evaluation/model-evaluation-workbench.js");

test("model evaluation workbench aggregates repeats, stability, tokens and tools", async () => {
  const suite = createCommandEvaluationSuite({
    id: "fixture-suite",
    execute: async ({ iteration }) => ({
      ok: true,
      results: [{
        caseId: "case-1",
        passed: true,
        score: 0.8,
        outputFingerprint: iteration === 1 ? "first" : "second",
        usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15, calls: 1 },
        tools: { calls: 2, errors: 0 }
      }]
    })
  });
  const report = await runModelEvaluationWorkbench({ suites: [suite], repeat: 2 });

  assert.equal(report.ok, true);
  assert.equal(report.summary.caseRunCount, 2);
  assert.equal(report.summary.usage.totalTokens, 30);
  assert.equal(report.summary.tools.calls, 4);
  assert.equal(report.suites[0].cases[0].stabilityRate, 0.5);
  assert.equal(report.suites[0].cases[0].uniqueOutputCount, 2);
  assert.match(renderModelEvaluationReport(report), /Model Evaluation Workbench/);
});

test("model evaluation workbench fails a baseline token regression gate", async () => {
  const suite = createCommandEvaluationSuite({
    id: "fixture-suite",
    execute: async () => ({
      ok: true,
      results: [{ caseId: "case-1", passed: true, usage: { totalTokens: 130 } }]
    })
  });
  const report = await runModelEvaluationWorkbench({
    suites: [suite],
    baseline: { summary: { passRate: 1, averageScore: 1, averageTokensPerCaseRun: 100 } },
    thresholds: { maxTokenIncreaseRatio: 0.2 }
  });

  assert.equal(report.ok, false);
  assert.equal(report.comparison.gates.find((item) => item.id === "baseline-token-growth").passed, false);
});

test("model evaluation workbench can apply an explicit aggregate pass-rate threshold", async () => {
  const suite = createCommandEvaluationSuite({
    id: "fixture-suite",
    execute: async () => ({
      results: [
        { caseId: "passing", passed: true },
        { caseId: "failing", passed: false, failures: [{ id: "quality", reason: "low score" }] }
      ]
    })
  });
  const accepted = await runModelEvaluationWorkbench({
    suites: [suite],
    thresholds: { minPassRate: 0.5 }
  });
  const rejected = await runModelEvaluationWorkbench({ suites: [suite] });

  assert.equal(accepted.ok, true);
  assert.equal(rejected.ok, false);
});

test("known evaluation reports normalize quality, search and legal case shapes", () => {
  const quality = normalizeKnownEvaluationReport("content-quality", {
    ok: true,
    results: [{ caseId: "q1", passed: true, after: { score: 0.9, failures: [] } }]
  });
  const search = normalizeKnownEvaluationReport("wiki-search", {
    ok: true,
    results: [{ id: "s1", passed: true }]
  });
  const legal = normalizeKnownEvaluationReport("legal-qa", {
    ok: false,
    results: [{ caseId: "l1", passed: false, failures: [{ id: "citation", reason: "missing" }] }]
  });

  assert.equal(quality.results[0].score, 0.9);
  assert.equal(search.results[0].caseId, "s1");
  assert.equal(legal.results[0].failures[0].id, "citation");
});

test("company profile live suite keeps audits in memory and evaluates generated output", async () => {
  const suite = createCompanyProfileModelEvaluationSuite({
    cases: [{ id: "company-1", material: { text: "source" }, checks: [] }],
    analyzeMaterial: async (_material, context) => {
      context.recordAuditEvent("model.token_usage", { inputTokens: 20, outputTokens: 10, totalTokens: 30 });
      context.recordAuditEvent("crawler.fetch.success", {});
      context.reportProgress({ stage: "ai-analysis" });
      return { title: "Fixture", type: "公司", engine: "model", sections: {} };
    }
  });
  const report = await suite.run({ iteration: 1 });

  assert.equal(report.ok, true);
  assert.equal(report.results[0].usage.totalTokens, 30);
  assert.equal(report.results[0].tools.calls, 1);
  assert.equal(report.results[0].metrics.progressEventCount, 1);
});
