const test = require("node:test");
const assert = require("node:assert/strict");

test("markdown report layout repair dry-run finds changes without writing", async () => {
  const { parseArgs, runMarkdownReportLayoutRepair } = await import("../scripts/repair-markdown-report-layout.mjs");
  const writes = [];
  const store = {
    listMarkdownReportLayoutRepairCandidates: async () => [{ id: "entry_1" }],
    readEntryById: async () => ({
      id: "entry_1",
      title: "Math Paper",
      type: "行业",
      renderMode: "markdown",
      entryRevision: 3,
      companyIntro: "# 摘要\n\n公式如下 $$J(\\theta)=\\max_\\theta r$$ 后续解释。\n\n# 参考来源\n\n1. 论文 - https://example.com/paper.pdf",
      sourceIds: []
    }),
    writeEntryRecord: async (entry) => {
      writes.push(entry);
      return { ok: true };
    }
  };

  const result = await runMarkdownReportLayoutRepair({
    store,
    apply: false,
    now: () => "2026-07-11T00:00:00.000Z"
  });

  assert.equal(result.checked, 1);
  assert.equal(result.changed, 1);
  assert.equal(result.applied, 0);
  assert.equal(result.profile, "layout_repair");
  assert.equal(writes.length, 0);
  assert.equal(parseArgs(["--profile", "legacy_hydration"]).profile, "legacy_hydration");
});

test("markdown report layout repair applies deterministic normalization", async () => {
  const { runMarkdownReportLayoutRepair } = await import("../scripts/repair-markdown-report-layout.mjs");
  const writes = [];
  const audits = [];
  const store = {
    listMarkdownReportLayoutRepairCandidates: async () => [{ id: "entry_1" }],
    readEntryById: async () => ({
      id: "entry_1",
      title: "Math Paper",
      type: "行业",
      renderMode: "markdown",
      companyIntro: "# 摘要\n\n公式如下 $$J(\\theta)=\\max_\\theta r$$ 后续解释。\n\n# 参考来源\n\n1. 论文 - https://example.com/paper.pdf",
      sourceIds: []
    }),
    commitMarkdownReportLayoutRepair: async ({ entry, nextEntry }) => {
      writes.push(nextEntry);
      audits.push({
        type: "industry.report.markdown_layout_repaired",
        detail: { entryId: entry.id }
      });
      return { ok: true };
    }
  };

  const result = await runMarkdownReportLayoutRepair({
    store,
    apply: true,
    now: () => "2026-07-11T00:00:00.000Z"
  });

  assert.equal(result.applied, 1);
  assert.equal(writes.length, 1);
  assert.match(writes[0].companyIntro, /\n\n\$\$J\(\\theta\)=\\max_\\theta r\$\$\n\n/);
  assert.equal(writes[0].data.reportQualityProfile, "layout_repair");
  assert.equal(writes[0].versions[0].reason, "规范化 Markdown 报告公式和参考来源布局");
  assert.equal(audits[0].type, "industry.report.markdown_layout_repaired");
});

test("markdown report layout repair reports math scan warnings", async () => {
  const { runMarkdownReportLayoutRepair } = await import("../scripts/repair-markdown-report-layout.mjs");
  const store = {
    listMarkdownReportLayoutRepairCandidates: async () => [{ id: "entry_1" }],
    readEntryById: async () => ({
      id: "entry_1",
      title: "Leaked Latex",
      type: "行业",
      renderMode: "markdown",
      entryRevision: 3,
      companyIntro: "# 摘要\n\n正文误漏 \\theta。\n\n# 参考来源\n\n1. 论文 - https://example.com/paper.pdf",
      sourceIds: []
    })
  };

  const result = await runMarkdownReportLayoutRepair({ store, apply: false });

  assert.equal(result.warningCount, 1);
  assert.equal(result.warnings[0].code, "markdown_math_scan_failed");
});

test("markdown report layout repair keeps applying after one entry fails", async () => {
  const { runMarkdownReportLayoutRepair } = await import("../scripts/repair-markdown-report-layout.mjs");
  const writes = [];
  const store = {
    listMarkdownReportLayoutRepairCandidates: async () => [{ id: "entry_bad" }, { id: "entry_good" }],
    readEntryById: async (id) => ({
      id,
      title: id,
      type: "行业",
      renderMode: "markdown",
      companyIntro: "# 摘要\n\n公式如下 $$J(\\theta)=\\max_\\theta r$$ 后续解释。\n\n# 参考来源\n\n1. 论文 - https://example.com/paper.pdf",
      sourceIds: []
    }),
    commitMarkdownReportLayoutRepair: async ({ nextEntry }) => {
      if (nextEntry.id === "entry_bad") return { ok: false, error: "质量不足" };
      writes.push(nextEntry);
      return { ok: true };
    }
  };

  const result = await runMarkdownReportLayoutRepair({
    store,
    apply: true,
    now: () => "2026-07-11T00:00:00.000Z"
  });

  assert.equal(result.changed, 2);
  assert.equal(result.applied, 1);
  assert.equal(result.failed, 1);
  assert.equal(result.failures[0].id, "entry_bad");
  assert.deepEqual(writes.map((entry) => entry.id), ["entry_good"]);
});
