const { assertTextFragment } = require("./helpers/text-assertions.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const { inspectPaperAnalysisQuality } = require("../industry-paper/paper-quality-gate-service.js");
const { buildPaperAnalysisPrompt, buildPaperAnalysisRepairPrompt, ensurePaperAnalysisStructure, normalizePaperAnalysisHeadings, normalizePaperAnalysisReport, repairPaperAnalysisReferences, selectEvidencePages } = require("../industry-paper/paper-analysis-report-builder.js");
const { buildPaperInterpretationSnapshot } = require("../industry-paper/paper-interpretation-snapshot.js");

const { buildValidPaperReport, buildPaperReportWithUnlinkedReferences } = require("./helpers/industry-paper-fixtures.js");
test("paper quality gate requires all non-technical reader sections", () => {
  const report = buildValidPaperReport();
  const quality = inspectPaperAnalysisQuality(report);
  assert.equal(quality.ok, true);
});

test("paper quality gate accepts natural provenance language without mechanical labels", () => {
  const report = buildValidPaperReport()
    .replaceAll("论文原文事实：", "论文正文显示，")
    .replaceAll("外部资料补充：", "根据公开资料，")
    .replaceAll("系统推断：", "据此可以判断，");

  assert.doesNotMatch(report, /论文原文|外部资料|系统推断|行业推断/u);
  const quality = inspectPaperAnalysisQuality(report);

  assert.equal(quality.ok, true);
  assert.equal(quality.claimCount, 1);
});

test("paper quality gate warns but accepts shallow mechanism analysis", () => {
  const report = buildValidPaperReport().replace(
    /# 核心机制与工作流程[\s\S]*?# 关键结论与成立条件/u,
    [
      "# 核心机制与工作流程",
      "论文原文事实：Page 1 显示该方法提升效率。系统推断：这项技术值得关注。",
      "# 关键结论与成立条件"
    ].join("\n\n")
  );

  const quality = inspectPaperAnalysisQuality(report);
  assert.equal(quality.ok, true);
  assert(quality.warnings.some((warning) => /核心机制分析深度有限/.test(warning)));
  assert(quality.missingTechnicalAspects.length >= 4);
});

test("paper report structure preserves a substantive partial report without placeholder sections", () => {
  const raw = buildValidPaperReport().replace(
    /# 工程、行业与商业化启发[\s\S]*?(?=\n# 影响力与引用情况)/u,
    ""
  );

  const normalized = ensurePaperAnalysisStructure(raw, { title: "Small Paper" }, { originalUrl: "https://example.com/paper.pdf" });
  const quality = inspectPaperAnalysisQuality(normalized);

  assert.equal(quality.ok, true);
  assert(quality.warnings.some((warning) => /缺少部分核心栏目/.test(warning)));
  assert.doesNotMatch(normalized, /系统未稳定|本栏目未在模型输出中稳定生成/);
  assert.doesNotMatch(normalized, /^# 工程、行业与商业化启发$/m);
});

test("paper report structure keeps a visible fallback when no canonical section exists", () => {
  const normalized = ensurePaperAnalysisStructure(
    "# 论文核心内容解读\n\n模型只返回了一段无法归入契约栏目的正文。",
    { title: "Small Paper" },
    { originalUrl: "https://example.com/paper.pdf" }
  );
  const quality = inspectPaperAnalysisQuality(normalized);

  assert.equal(quality.ok, false);
  assert.equal(quality.reason, "论文解读仍含自动补位文本");
  assert.match(normalized, /^# 核心机制与工作流程$/m);
});

test("paper heading normalizer canonicalizes numbered or nested core headings", () => {
  const raw = buildValidPaperReport()
    .replace("# 30秒结论", "## 1. 这篇论文讲了什么：")
    .replace("# 核心机制与工作流程", "## 二、技术分析与实现讲解（给技术人员）")
    .replace("# 工程、行业与商业化启发", "# 第四章 行业价值与商业化距离")
    .replace("# 参考来源", "## 资料来源");

  const normalized = normalizePaperAnalysisHeadings(raw);

  assert.match(normalized, /^# 30秒结论$/m);
  assert.match(normalized, /^# 核心机制与工作流程$/m);
  assert.match(normalized, /^# 工程、行业与商业化启发$/m);
  assert.match(normalized, /^# 参考来源$/m);
  assert.equal(inspectPaperAnalysisQuality(normalized).ok, true);
});

test("paper analysis prompt requires type-aware claim evidence interpretation", () => {
  const prompt = buildPaperAnalysisPrompt({
    paperMetadata: { title: "Technical Paper" },
    parsedPaper: {
      pages: [
        { page: 1, text: "Abstract contribution." },
        { page: 8, text: "Method architecture and algorithm." },
        { page: 15, text: "Experiments baseline ablation implementation details." }
      ]
    }
  });

  assert.match(prompt, /论文类型：/);
  assert.match(prompt, /## 核心概念/);
  assert.match(prompt, /## 理论到实现映射/);
  assert.match(prompt, /\| 结论 \| 证据类型 \| 成立条件 \| 未覆盖范围 \| 证据定位 \|/);
  assert.match(prompt, /形式化论文重点解释定义、定理、假设和反例/);
  assert.match(prompt, /懂技术的同事当面解释/);
  assert.match(prompt, /不得输出研究计划、问题清单、撰写指引/);
  assert.match(prompt, /不是在给作者写审稿意见/);
});

test("paper repair prompt removes research planning language and restores reader-facing prose", () => {
  const prompt = buildPaperAnalysisRepairPrompt({
    paperMetadata: { title: "Long-Horizon Agents" },
    draftReport: "# 具体研究问题清单\n本清单用于指导报告撰写。",
    quality: { reason: "论文解读混入研究计划或写作指令" }
  });

  assert.match(prompt, /删除.*研究计划、问题清单、撰写指引/);
  assert.match(prompt, /向非本领域读者解释的语气/);
  assert.match(prompt, /第一段直接回答论文做了什么、核心新意和为什么值得关心/);
});

test("paper quality gate rejects a research plan disguised as a completed interpretation", () => {
  const report = buildValidPaperReport().replace(
    "论文类型：实证机器学习",
    "论文类型：实证机器学习\n\n# 具体研究问题清单\n\n本清单以可直接据此撰写报告为目标。"
  );

  const quality = inspectPaperAnalysisQuality(report);

  assert.equal(quality.ok, false);
  assert.equal(quality.reason, "论文解读混入研究计划或写作指令");
  assert(quality.writingStyleIssues.includes("research_question_list"));
  assert(quality.writingStyleIssues.includes("writer_todo"));
});

test("paper writing gate keeps domain acceptance criteria in explanatory prose", () => {
  const report = buildValidPaperReport().replace(
    "## 工作链路",
    "## 工作链路\n\n管理器会为下一步定义目标、验收标准和边界约束，执行后再由审计器核对环境事实。"
  );

  const quality = inspectPaperAnalysisQuality(report);

  assert.equal(quality.ok, true);
  assert.deepEqual(quality.writingStyleIssues, []);
});

test("paper writing gate rejects acceptance criteria used as report instructions", () => {
  const report = buildValidPaperReport().replace(
    "论文类型：实证机器学习",
    "论文类型：实证机器学习\n\n本报告的验收标准：输出必须覆盖全部栏目。"
  );

  const quality = inspectPaperAnalysisQuality(report);

  assert.equal(quality.ok, false);
  assert.deepEqual(quality.writingStyleIssues, ["coverage_check"]);
});

test("paper evidence pages include technical method and evaluation pages", () => {
  const pages = Array.from({ length: 20 }, (_, index) => ({
    page: index + 1,
    text: `ordinary page ${index + 1}`
  }));
  pages[8].text = "Method architecture algorithm training inference details.";
  pages[13].text = "Experiment evaluation benchmark baseline result.";
  pages[17].text = "Appendix implementation hyperparameter limitation.";

  const selected = selectEvidencePages(pages, { maxPages: 8 }).map((page) => page.page);
  assert(selected.includes(9));
  assert(selected.includes(14));
  assert(selected.includes(18));
});

test("paper evidence pages include formal proofs and system boundaries", () => {
  const pages = Array.from({ length: 30 }, (_, index) => ({ page: index + 1, text: `ordinary page ${index + 1}` }));
  pages[10].text = "Theorem 7. Recovery exactness. Proof by induction with an independence assumption.";
  pages[20].text = "Implementation maps the calculus to a runtime component lifecycle.";
  pages[27].text = "Discussion of system boundary, limitations, threats to validity and future work.";

  const selected = selectEvidencePages(pages, { maxPages: 9 }).map((page) => page.page);
  assert(selected.includes(11));
  assert(selected.includes(21));
  assert(selected.includes(28));
});

test("paper evidence pages prefer the conclusion over reference-list keyword noise", () => {
  const pages = [
    { page: 1, text: "Abstract and introduction." },
    { page: 2, text: "Method architecture." },
    { page: 3, text: "8. Conclusion\nThe paper concludes with its validated scope." },
    { page: 4, text: "References\n[1] Method and conclusion survey.\n[2] System implementation.\n[3] Formal theorem.\n[4] Evaluation benchmark." }
  ];

  const selected = selectEvidencePages(pages, { maxPages: 4 }).map((page) => page.page);
  assert(selected.includes(3));
  assert(!selected.includes(4));
});

test("paper interpretation snapshot persists type and claim evidence matrix", () => {
  const snapshot = buildPaperInterpretationSnapshot(buildValidPaperReport());

  assert.equal(snapshot.contractVersion, "paper_interpretation_v3");
  assert.equal(snapshot.paperType, "实证机器学习");
  assert.equal(snapshot.claims.length, 1);
  assert.equal(snapshot.claims[0].conditions, "使用论文给定数据和 baseline");
  assert.deepEqual(snapshot.evidenceTypes, ["定量实验", "消融/对照"]);
});

test("paper interpretation snapshot reads a bold paper type label", () => {
  const report = buildValidPaperReport().replace(
    "论文类型：实证机器学习",
    "**论文类型：系统/工程**（附带基准测评与消融对照）。"
  );

  const snapshot = buildPaperInterpretationSnapshot(report);

  assert.equal(snapshot.paperType, "系统/工程");
  assert.equal(inspectPaperAnalysisQuality(report).paperType, "系统/工程");
});

test("paper quality gate allows pending references to end without sentence punctuation", () => {
  const report = [
    buildValidPaperReport(),
    "# 待核验参考",
    "- 需要进一步核验工程复现是否通过"
  ].join("\n\n");

  assert.equal(inspectPaperAnalysisQuality(report).ok, true);
});

test("paper quality gate still rejects truncated body conclusions", () => {
  const report = [
    buildValidPaperReport(),
    "# 附加说明",
    "系统推断：这是一个早期但有产业参考价值的信号，需要通过"
  ].join("\n\n");

  const quality = inspectPaperAnalysisQuality(report);
  assert.equal(quality.ok, false);
  assert.equal(quality.reason, "论文解读疑似截断");
});

test("paper reports repair no-url formal references from paper metadata", () => {
  const report = buildPaperReportWithUnlinkedReferences();

  const quality = inspectPaperAnalysisQuality(report);
  assert.equal(quality.ok, true);
  assert(quality.warnings.some((warning) => /正式参考来源缺少 URL/.test(warning)));

  const repaired = repairPaperAnalysisReferences(report, {
    doi: "10.48550/arXiv.1706.03762",
    arxivId: "1706.03762"
  }, {
    originalUrl: "https://arxiv.org/abs/1706.03762"
  });

  assert.match(repaired, /# 参考来源/);
  assertTextFragment(repaired, "https://arxiv.org/abs/1706.03762");
  assertTextFragment(repaired, "https://doi.org/10.48550/arXiv.1706.03762");
  assert.doesNotMatch(repaired, /^# 待核验参考$/m);
  assert.equal(inspectPaperAnalysisQuality(repaired).ok, true);
});

test("paper report normalization separates display math blocks before storage", () => {
  const raw = buildValidPaperReport().replace(
    "论文原文事实：算法通过目标函数 loss=L_task+λL_reg 优化，指标包括 accuracy 和 F1。",
    () => "论文原文事实：核心目标如下 $$J(\\theta)=\\max_\\theta \\mathbb{E}[r]$$ 后续再解释该目标。"
  );
  const normalized = normalizePaperAnalysisReport(
    raw,
    { title: "Math Paper", arxivId: "2505.03335" },
    { originalUrl: "https://arxiv.org/abs/2505.03335" }
  );

  assert.match(normalized, /\n\n\$\$J\(\\theta\)=\\max_\\theta \\mathbb\{E\}\[r\]\$\$\n\n/);
  assert.doesNotMatch(normalized, /如下 \$\$J/);
});
