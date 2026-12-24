/* eslint no-unused-vars: 0 -- split scenario files share one fixture module */
"use strict";

const {
  test,
  assert,
  Result,
  buildWeeklyDigest,
  createWeeklyFinancingResearchService,
  buildWeeklyFinancingResearchPrompt,
  inspectWeeklyResearchReport,
  normalizeWeeklyResearchReportHeadings,
  validAiReport,
  events,
  cleanResearchAuditService,
  buildValidCompareReport
} = require("./helpers/weekly-financing-research-fixtures.js");

test("weekly financing research prompt removes internal source references and keeps external URLs", () => {
  const digest = buildWeeklyDigest([{
    ...events[0],
    sourceTitles: ["IT桔子 weekly_event_radar_entry_entry_mr3g6j8m_uhbmx"],
    sourceUrls: [
      "weekly_event_radar_entry_entry_mr3g6j8m_uhbmx",
      "https://example.cn/public"
    ]
  }], {
    from: "2026-06-26",
    to: "2026-07-02",
    variant: "cn"
  });
  const prompt = buildWeeklyFinancingResearchPrompt(digest);

  assert.match(prompt, /来源标题：IT桔子/);
  assert.match(prompt, /来源URL：https:\/\/example\.cn\/public/);
  assert.doesNotMatch(prompt, /weekly_event_radar_entry/);
});

test("weekly financing research prompt uses independent US-only and CN-only templates", () => {
  const usPrompt = buildWeeklyFinancingResearchPrompt(buildWeeklyDigest(events.filter((event) => event.region === "OVERSEAS"), {
    from: "2026-06-26",
    to: "2026-07-02",
    region: "us"
  }));
  const cnPrompt = buildWeeklyFinancingResearchPrompt(buildWeeklyDigest(events.filter((event) => event.region === "CN"), {
    from: "2026-06-26",
    to: "2026-07-02",
    variant: "cn"
  }));

  assert.match(usPrompt, /这是海外公司周报/);
  assert.match(usPrompt, /# 资本流向与结构变化/);
  assert.doesNotMatch(usPrompt, /# 中国大额融资Top 10/);
  assert.doesNotMatch(usPrompt, /以下是中国/);
  assert.match(cnPrompt, /这是中国公司周报/);
  assert.match(cnPrompt, /# 地区与阶段对照/);
  assert.doesNotMatch(cnPrompt, /# 海外大额融资Top 10/);
  assert.doesNotMatch(cnPrompt, /以下是海外/);
});

test("weekly financing research report inspection rejects missing or cross-region sections", () => {
  const compareReport = [
    "# 摘要",
    "# 海外大额融资Top 10",
    "# 中国大额融资Top 10",
    "# 海外Seed和A轮创业动向",
    "# 中国Seed和A轮创业动向",
    "# 国内与海外投资趋势对比",
    "# 专题方向与机构信号",
    "# 风险与待核验信息",
    "# 参考来源"
  ].join("\n");
  const usReport = [
    "# 摘要",
    "# 海外大额融资Top 10",
    "# 海外Seed和A轮创业动向",
    "# 海外投资趋势分析",
    "# 专题方向与机构信号",
    "# 风险与待核验信息",
    "# 参考来源",
    "- https://example.com/funding"
  ].join("\n");
  const cnReport = [
    "# 摘要",
    "# 中国大额融资Top 10",
    "# 中国Seed和A轮创业动向",
    "# 中国投资趋势分析",
    "# 专题方向与机构信号",
    "# 风险与待核验信息",
    "# 参考来源",
    "- https://example.cn/news"
  ].join("\n");

  assert.equal(inspectWeeklyResearchReport(compareReport).ok, false);
  assert.equal(inspectWeeklyResearchReport(`${compareReport}\n- https://example.com`).ok, true);
  const danglingCitation = inspectWeeklyResearchReport(
    `${compareReport}\n融资判断依赖外部数据[18]。\n- [1] [Source](https://example.com/source)`
  );
  assert.equal(danglingCitation.ok, true);
  assert.deepEqual(danglingCitation.missingCitations, ["18"]);
  assert.match(danglingCitation.warnings.join(" "), /未绑定外部 URL.*\[18\]/);
  assert.equal(danglingCitation.reason, "");
  assert.equal(inspectWeeklyResearchReport(
    `${compareReport}\n融资判断依赖外部数据[18]。\n- [18] [Source](https://example.com/source)`
  ).ok, true);
  const chineseColonReferences = normalizeWeeklyResearchReportHeadings([
    compareReport,
    "融资判断依赖外部数据[18]。",
    "[18] Example: Funding Source：https://example.com/source",
    "",
    "[19] Second Source：https://example.com/second"
  ].join("\n"));
  assert.match(chineseColonReferences, /^- \[18\] \[Example: Funding Source\]\(https:\/\/example\.com\/source\)$/m);
  assert.match(chineseColonReferences, /^- \[19\] \[Second Source\]\(https:\/\/example\.com\/second\)$/m);
  assert.match(chineseColonReferences, /source\)\n\n- \[19\]/);
  assert.equal(inspectWeeklyResearchReport(chineseColonReferences).ok, true);
  const internalReference = normalizeWeeklyResearchReportHeadings([
    compareReport,
    "融资判断引用内部档案[20]。",
    "[20] Internal Entry：wiki://entry/entry_20",
    "[21] External Source：https://example.com/source"
  ].join("\n"));
  assert.match(internalReference, /^- \[20\] \[Internal Entry\]\(wiki:\/\/entry\/entry_20\)$/m);
  assert.deepEqual(inspectWeeklyResearchReport(internalReference).missingCitations, []);
  assert.equal(inspectWeeklyResearchReport(`${compareReport}\n- https://example.com\n# 下周跟踪清单`).ok, false);
  assert.equal(inspectWeeklyResearchReport(`${compareReport}\n- https://example.com\n# 值得继续跟踪的问题`).ok, false);
  assert.equal(inspectWeeklyResearchReport(`${usReport}\n# 中国大额融资Top 10`, { region: "us" }).ok, false);
  assert.equal(inspectWeeklyResearchReport(`${cnReport}\n# 海外大额融资Top 10`, { variant: "cn" }).ok, false);

  const compactCnReport = cnReport.replace("# 中国大额融资Top 10", "## 中国大额融资Top10");
  assert.equal(inspectWeeklyResearchReport(compactCnReport, { variant: "cn" }).ok, true);
  assert.match(normalizeWeeklyResearchReportHeadings(compactCnReport), /^# 中国大额融资Top 10$/m);
  assert.equal(inspectWeeklyResearchReport(`${usReport}\n## 中国大额融资Top10`, { region: "us" }).ok, false);
});

test("weekly financing research service runs injected research client and returns quality metadata", async () => {
  const digest = buildWeeklyDigest(events, { from: "2026-06-26", to: "2026-07-02" });
  let capturedPrompt = "";
  const service = createWeeklyFinancingResearchService({
    researchAuditService: cleanResearchAuditService,
    now: () => "2026-07-02T00:00:00.000Z",
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async ({ prompt }) => {
        capturedPrompt = prompt;
        return {
          threadId: "thread_1",
          assistantId: "open_deep_research",
          report: buildValidCompareReport(),
          sources: [{ url: "https://example.com/funding" }]
        };
      }
    }
  });

  const result = await service.runWeeklyFinancingResearch({ digest });

  assert.match(capturedPrompt, /完整结构化融资事件/);
  assert.equal(result.ok, true);
  assert.equal(result.status, "completed");
  assert.equal(result.threadId, "thread_1");
  assert.equal(result.sourceCount, 1);
  assert.equal(result.startedAt, "2026-07-02T00:00:00.000Z");
  assert.equal(result.completedAt, "2026-07-02T00:00:00.000Z");
});

test("weekly financing research service repairs headings and fails low-quality reports", async () => {
  const repaired = await createWeeklyFinancingResearchService({
    researchAuditService: cleanResearchAuditService,
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => ({
        report: [
          "# 国内与海外投融资深度研究报告",
          "## # 摘要",
          "本周融资活跃。",
          "## # 海外大额融资Top 10",
          "## # 中国大额融资Top 10",
          "## # 海外Seed和A轮创业动向",
          "## # 中国Seed和A轮创业动向",
          "## # 国内与海外投资趋势对比",
          "## # 专题方向与机构信号",
          "## # 风险与待核验信息",
          "## # 参考来源",
          "[1] Example Funding Source: https://example.com/funding"
        ].join("\n"),
        sources: [{ url: "https://example.com/funding" }]
      })
    }
  }).runWeeklyFinancingResearch({ digest: buildWeeklyDigest(events, { from: "2026-06-26", to: "2026-07-02" }) });
  const failed = await createWeeklyFinancingResearchService({
    researchAuditService: cleanResearchAuditService,
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => ({
        report: "# 摘要\n缺少章节和来源。",
        sources: []
      })
    }
  }).runWeeklyFinancingResearch({ digest: buildWeeklyDigest(events, { from: "2026-06-26", to: "2026-07-02" }) });

  assert.equal(repaired.ok, true);
  assert.match(repaired.report, /^# 摘要$/m);
  assert.match(repaired.report, /^- \[1\] \[Example Funding Source\]\(https:\/\/example\.com\/funding\)$/m);
  assert.equal(failed.ok, false);
  assert.equal(failed.status, "failed");
  assert.match(failed.error, /缺少章节/);
});

test("healthcare weekly research uses the shared low-sensitivity fact gate", async () => {
  const digest = buildWeeklyDigest([{
    ...events[0],
    companyName: "康宁医疗",
    displayName: "康宁医疗",
    industry: "医疗器械"
  }], { from: "2026-06-26", to: "2026-07-02", variant: "healthcare" });
  const report = [
    "# 摘要",
    "康宁医疗的公开资料补充了一家投资方。",
    "# 中国医疗融资公司",
    "# 海外医疗融资公司",
    "# 医疗细分赛道分析",
    "# 国内与海外医疗投资对比",
    "# 重点公司观察",
    "# 风险与待核验信息",
    "# 参考来源",
    "- https://example.com/health"
  ].join("\n");
  const service = createWeeklyFinancingResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => ({ report, sources: [{ url: "https://example.com/health" }] })
    },
    structuredJsonModelService: {
      generateJson: async ({ prompt }) => {
        assert.match(prompt, /变体：healthcare/);
        return Result.ok({
          value: {
            issues: [{
              severity: "high",
              type: "funding_fact_conflict",
              claimScope: "weekly_event",
              companyName: "康宁医疗",
              message: "系统投资方为空，报告引用了有来源的投资方"
            }]
          }
        });
      }
    }
  });

  const result = await service.runWeeklyFinancingResearch({ digest });

  assert.equal(result.ok, true);
  assert.equal(result.status, "completed_with_warnings");
  assert.deepEqual(result.quality.factAudit.blockingIssues, []);
  assert.equal(result.quality.factAudit.issues[0].blockingDecision, "warning");
});
