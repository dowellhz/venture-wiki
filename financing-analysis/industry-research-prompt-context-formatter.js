"use strict";

function formatIndustryResearchPromptContext(snapshot = {}) {
  const quality = snapshot.dataQuality || {};
  const capital = snapshot.capitalStructure || {};
  const baseline = snapshot.historicalBaseline || {};
  const lines = [
    "## 行业研究结构化快照",
    `- 框架：${snapshot.frameworkId || "industry-research-v2"}`,
    `- 报告模式：${snapshot.mode || ""}`,
    `- 周期：${snapshot.period?.from || ""} 至 ${snapshot.period?.to || ""}`,
    `- 样本事件：${quality.eventCount || 0} 起`,
    `- 精确金额：${quality.exactAmountCount || 0} 起，合计 ${formatCny(quality.exactAmountCny)}`,
    `- 区间/模糊/未披露：${quality.rangeAmountCount || 0}/${quality.vagueAmountCount || 0}/${quality.undisclosedAmountCount || 0} 起`,
    `- 来源覆盖率：${formatPercent(quality.sourceCoverageRate)}`,
    `- 未分类行业：${quality.unclassifiedIndustryCount || 0} 起`,
    `- 历史基线：${baseline.available ? `${baseline.bucketCount || 0} 个${baseline.period || "周期"}桶` : "不可用；不得声称增长、下降或趋势形成"}`,
    "",
    "## 资本结构",
    formatGroups("地区", capital.regions),
    formatGroups("行业/技术层", capital.industries),
    formatGroups("轮次", capital.rounds),
    "",
    "## 行业命题跟踪",
    formatTheses(snapshot.thesisTracker),
    "",
    "## 数据质量约束",
    ...(quality.warnings?.length ? quality.warnings.map((warning) => `- ${warning}`) : ["- 当前没有额外结构化数据质量 warning。"])
  ];
  return lines.join("\n");
}

function formatGroups(label, groups = []) {
  if (!Array.isArray(groups) || !groups.length) return `- ${label}：无可用数据`;
  const values = groups.slice(0, 10).map((item) => (
    `${item.key} ${item.eventCount} 起（精确金额 ${item.exactAmountCount} 起，模糊 ${item.vagueAmountCount} 起）`
  ));
  return `- ${label}：${values.join("；")}`;
}

function formatTheses(values = []) {
  if (!Array.isArray(values) || !values.length) return "- 当前没有满足结构化证据规则的行业命题，不得用套话补齐。";
  return values.map((thesis, index) => [
    `${index + 1}. ${thesis.name || thesis.id || "未命名命题"}`,
    `   - 状态：${thesis.status || "initial_baseline"}`,
    `   - 观察：${thesis.observation || ""}`,
    `   - 解释：${thesis.interpretation || ""}`,
    `   - 价值获取：${thesis.valueCapture || ""}`,
    `   - 赢家形态：${thesis.winnerArchetype || ""}`,
    `   - 反向证据：${(thesis.counterEvidence || []).join("；") || "未提供"}`,
    `   - 证伪条件：${(thesis.invalidationConditions || []).join("；") || "未提供"}`
  ].join("\n")).join("\n");
}

function formatCny(value) {
  const amount = Number(value || 0);
  if (!Number.isFinite(amount) || amount <= 0) return "0 元";
  if (amount >= 100_000_000) return `${trimNumber(amount / 100_000_000)} 亿元`;
  if (amount >= 10_000) return `${trimNumber(amount / 10_000)} 万元`;
  return `${Math.round(amount)} 元`;
}

function formatPercent(value) {
  const number = Number(value || 0);
  return `${trimNumber(number * 100)}%`;
}

function trimNumber(value) {
  return Number(value).toFixed(2).replace(/\.?0+$/u, "");
}

module.exports = { formatIndustryResearchPromptContext };
