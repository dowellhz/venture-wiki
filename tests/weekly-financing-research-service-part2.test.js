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

test("weekly financing research prompt includes fixed headings and structured events", () => {
  const digest = buildWeeklyDigest(events, { from: "2026-06-26", to: "2026-07-02" });
  const prompt = buildWeeklyFinancingResearchPrompt(digest);

  assert.match(prompt, /# 本周核心资本信号/);
  assert.match(prompt, /# 资本流向与结构变化/);
  assert.match(prompt, /# 大额事件与异常值/);
  assert.match(prompt, /# 早期资本结构/);
  assert.match(prompt, /# 地区与阶段对照/);
  assert.match(prompt, /以下是系统聚合的专题方向/);
  assert.match(prompt, /以下是趋势快照和关键信号/);
  assert.match(prompt, /事件 1/);
  assert.match(prompt, /大额融资 Top10 已由系统按标准化人民币金额降序排序/);
  assert.match(prompt, /标准化排序金额（人民币）：约1\.44亿元/);
  assert.match(prompt, /Example AI/);
  assert.match(prompt, /事件ID：/);
  assert.match(prompt, /证据等级：strong/);
  assert.match(prompt, /当前状态：published/);
  assert.match(prompt, /来源URL：https:\/\/example\.com\/funding/);
  assert.match(prompt, /不要从零发现本周融资事件/);
  assert.match(prompt, /不要用补充搜索结果新增融资公司/);
  assert.match(prompt, /不要把单纯业务线索为空列入待核验/);
  assert.doesNotMatch(prompt, /业务线索：待核验/);
  assert.match(prompt, /业务线索：未披露/);
});

test("weekly financing research prompt supports healthcare weekly report", () => {
  const digest = buildWeeklyDigest([{
    ...events[0],
    companyName: "康宁医疗",
    displayName: "康宁医疗",
    industry: "医疗器械",
    summary: "研发医院手术设备。"
  }, {
    ...events[1],
    companyName: "CareLoop",
    displayName: "CareLoop",
    industry: "healthcare AI",
    summary: "Patient care workflow software."
  }], { from: "2026-06-26", to: "2026-07-02", variant: "healthcare" });
  const prompt = buildWeeklyFinancingResearchPrompt(digest);

  assert.match(prompt, /医疗行业周报/);
  assert.match(prompt, /# 本周核心行业判断/);
  assert.match(prompt, /# 行业阶段与关键变量/);
  assert.match(prompt, /# 价值链与资本流向/);
  assert.match(prompt, /# 需求侧与商业化证据/);
  assert.match(prompt, /康宁医疗/);
  assert.match(prompt, /CareLoop/);
  assert.doesNotMatch(prompt, /# 海外大额融资Top 10/);
});

test("weekly financing research inspection supports healthcare report headings", () => {
  const report = [
    "# 摘要",
    "# 中国医疗融资公司",
    "# 海外医疗融资公司",
    "# 医疗细分赛道分析",
    "# 国内与海外医疗投资对比",
    "# 重点公司观察",
    "# 风险与待核验信息",
    "# 参考来源",
    "- https://example.com/health"
  ].join("\n");

  assert.equal(inspectWeeklyResearchReport(report, { variant: "healthcare" }).ok, true);
  assert.equal(inspectWeeklyResearchReport(`${report}\n# 海外大额融资Top 10`, { variant: "healthcare" }).ok, false);
});

test("healthcare weekly research auto-repairs structure and releases insight warnings", async () => {
  const digest = buildWeeklyDigest([{
    ...events[0],
    companyName: "康宁医疗",
    displayName: "康宁医疗",
    industry: "医疗器械"
  }], { from: "2026-06-26", to: "2026-07-02", variant: "healthcare" });
  const repairedReport = [
    "# 摘要",
    "资本可能从单点器械转向连续服务，这一判断仍可能被支付数据推翻[1]。",
    "# 中国医疗融资公司",
    "# 海外医疗融资公司",
    "# 医疗细分赛道分析",
    "# 国内与海外医疗投资对比",
    "# 重点公司观察",
    "# 风险与待核验信息",
    "# 参考来源",
    "- [1] [Healthcare Source](https://example.com/health)"
  ].join("\n");
  let repairCalls = 0;
  const service = createWeeklyFinancingResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => ({
        report: repairedReport.replace("# 重点公司观察\n", ""),
        sources: [{ url: "https://example.com/health" }]
      })
    },
    researchAuditService: {
      auditReport: async () => Result.ok({
        auditUnavailable: false,
        issues: [{
          severity: "medium",
          type: "unsupported_claim",
          claimScope: "analysis",
          blockingDecision: "warning",
          message: "支付数据尚未完全验证该投资判断"
        }],
        blockingIssues: [],
        contentIssues: [],
        warnings: ["支付数据尚未完全验证该投资判断"]
      })
    },
    reportRepairService: {
      isEnabled: () => true,
      repairReport: async () => {
        repairCalls += 1;
        return Result.ok({ report: repairedReport, sources: [{ url: "https://example.com/health" }] });
      }
    }
  });

  const result = await service.runWeeklyFinancingResearch({ digest });

  assert.equal(repairCalls, 1);
  assert.equal(result.ok, true);
  assert.equal(result.status, "completed_with_warnings");
  assert.match(result.report, /资本可能从单点器械转向连续服务/);
  assert.deepEqual(result.quality.factAudit.blockingIssues, []);
  assert.match(result.quality.warnings.join(" "), /支付数据尚未完全验证/);
});

test("CN weekly research releases citation and content warnings when optional repair destroys structure", async () => {
  const digest = buildWeeklyDigest(events.filter((event) => event.region === "CN"), {
    from: "2026-08-03",
    to: "2026-08-09",
    variant: "cn"
  });
  const rawReport = [
    "# 摘要",
    "本周判断引用内部档案[1]，另有一项来源待补[36]。",
    "# 中国大额融资Top 10",
    "大额融资保持集中。",
    "# 中国Seed和A轮创业动向",
    "早期项目继续活跃。",
    "# 中国投资趋势分析",
    "产业资本与财务投资人共同布局。",
    "# 专题方向与机构信号",
    "AI 与机器人出现交叉信号。",
    "# 风险与待核验信息",
    "来源缺口作为 warning 保留。",
    "# 参考来源",
    "[1] Internal Entry：wiki://entry/entry_1",
    "[2] External Source：https://example.com/source",
    "[36] Source pending"
  ].join("\n");
  let repairCalls = 0;
  const service = createWeeklyFinancingResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => ({
        report: rawReport,
        sources: [{ url: "https://example.com/source" }]
      })
    },
    researchAuditService: {
      auditReport: async () => ({
        auditUnavailable: false,
        issues: [],
        blockingIssues: [],
        contentIssues: [{
          type: "repetition",
          section: "中国投资趋势分析",
          message: "趋势分析存在重复",
          evidence: "重复内容",
          repairInstruction: "减少重复"
        }],
        warnings: []
      })
    },
    reportRepairService: {
      isEnabled: () => true,
      repairReport: async () => {
        repairCalls += 1;
        return Result.ok({ report: "# 摘要\n只有一段被过度压缩的定点改写。" });
      }
    }
  });

  const result = await service.runWeeklyFinancingResearch({ digest });

  assert.equal(repairCalls, 1);
  assert.equal(result.ok, true);
  assert.equal(result.status, "completed_with_warnings");
  assert.match(result.report, /# 中国Seed和A轮创业动向/);
  assert.doesNotMatch(result.report, /过度压缩/);
  assert.match(result.quality.warnings.join(" "), /\[36\]/);
  assert.match(result.quality.repairError, /严重不完整/);
  assert.deepEqual(result.quality.factAudit.blockingIssues, []);
});

test("weekly research releases low insight scores when enhancement is unavailable", async () => {
  const digest = buildWeeklyDigest(events, { from: "2026-06-26", to: "2026-07-02", variant: "ai" });
  const insightQuality = {
    available: true,
    insightCount: 2,
    overall: 2.6,
    warnings: ["证伪条件不足"],
    needsEnhancement: true
  };
  const service = createWeeklyFinancingResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => ({
        report: validAiReport(),
        sources: [{ url: "https://example.com/funding" }]
      })
    },
    researchAuditService: {
      auditReport: async () => ({
        auditUnavailable: false,
        issues: [],
        blockingIssues: [],
        contentIssues: [],
        insightQuality,
        warnings: ["Insight：证伪条件不足"]
      })
    },
    reportRepairService: { isEnabled: () => false }
  });

  const result = await service.runWeeklyFinancingResearch({ digest });

  assert.equal(result.ok, true);
  assert.equal(result.status, "completed_with_warnings");
  assert.equal(result.quality.factAudit.insightQuality.overall, 2.6);
  assert.match(result.quality.repairError, /保留真实研究稿/);
});

test("non-AI weekly research retains the report when the shared audit is unavailable", async () => {
  const digest = buildWeeklyDigest(events, { from: "2026-06-26", to: "2026-07-02" });
  const service = createWeeklyFinancingResearchService({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => ({
        report: buildValidCompareReport(),
        sources: [{ url: "https://example.com/funding" }]
      })
    }
  });

  const result = await service.runWeeklyFinancingResearch({ digest });

  assert.equal(result.ok, false);
  assert.match(result.error, /事实审计不可用/);
  assert.match(result.report, /# 摘要/);
});
