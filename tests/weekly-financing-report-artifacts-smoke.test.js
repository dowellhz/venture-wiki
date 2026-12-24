"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

test("weekly financing report artifact smoke parses default weekly ids", async () => {
  const { readOptions } = await import("../scripts/smoke-weekly-financing-report-artifacts.mjs");
  const options = readOptions(["--variant=healthcare", "--from=2026-07-06", "--to=2026-07-12"], {});

  assert.equal(options.entryId, "weekly_healthcare_financing_brief_2026-07-06_2026-07-12");
  assert.equal(options.outputDir, "data/weekly-financing/healthcare_2026-07-06_2026-07-12");
});

test("weekly financing report artifact smoke accepts complete report artifacts", async () => {
  const { evaluateWeeklyFinancingReportArtifacts } = await import("../scripts/smoke-weekly-financing-report-artifacts.mjs");
  const result = evaluateWeeklyFinancingReportArtifacts({
    options: { minBodyChars: 3000, minReportChars: 3000, minPdfBytes: 120000 },
    entry: {
      id: "weekly_healthcare_financing_brief_2026-07-06_2026-07-12",
      title: "医疗行业周报",
      type: "速递",
      renderMode: "markdown",
      companyIntro: "# 摘要\n\n" + "完整正文。".repeat(1000),
      companyIntroPreview: "# 摘要\n\n" + "完整正文。".repeat(30),
      companyIntroBytes: 12000,
      weeklyFinancing: { outputDir: "data/weekly-financing/healthcare_2026-07-06_2026-07-12" }
    },
    outputDir: "/repo/data/weekly-financing/healthcare_2026-07-06_2026-07-12",
    report: "# 摘要\n\n" + "研究报告。".repeat(1000),
    existingPdf: Buffer.alloc(180000),
    renderedPdf: { ok: true, buffer: Buffer.alloc(200000), filename: "医疗行业周报.pdf" }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.failures, []);
});

test("weekly financing report artifact smoke rejects preview-only entries and small PDFs", async () => {
  const { evaluateWeeklyFinancingReportArtifacts } = await import("../scripts/smoke-weekly-financing-report-artifacts.mjs");
  const result = evaluateWeeklyFinancingReportArtifacts({
    options: { minBodyChars: 3000, minReportChars: 3000, minPdfBytes: 120000, entryId: "weekly_bad" },
    entry: {
      id: "weekly_bad",
      type: "速递",
      renderMode: "markdown",
      companyIntro: "预览正文".repeat(40),
      companyIntroPreview: "预览正文".repeat(40),
      weeklyFinancing: { outputDir: "data/weekly-financing/bad" }
    },
    outputDir: "/repo/data/weekly-financing/bad",
    report: "短报告",
    existingPdf: Buffer.alloc(1000),
    renderedPdf: { ok: true, buffer: Buffer.alloc(1000), filename: "bad.pdf" }
  });

  assert.equal(result.ok, false);
  assert.match(result.failures.join("\n"), /entry body too short/);
  assert.match(result.failures.join("\n"), /preview only/);
  assert.match(result.failures.join("\n"), /research report too short/);
  assert.match(result.failures.join("\n"), /existing attachment pdf too small/);
  assert.match(result.failures.join("\n"), /rendered entry pdf too small/);
});
