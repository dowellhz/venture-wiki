"use strict";

const {
  formatEventForPrompt,
  formatEventGroupForPrompt,
  formatInvestorActivityForPrompt,
  formatIndustryResearchContextForPrompt,
  formatInvestmentThemesForPrompt,
  formatSignalAlertsForPrompt,
  formatThematicSectionsForPrompt,
  formatTrendSnapshotForPrompt
} = require("./weekly-financing-research-prompt-formatters.js");
const { getIndustryResearchProfile } = require("../financing-analysis/public.js");

function buildHealthcareWeeklyFinancingResearchPrompt(digest = {}) {
  const profile = getIndustryResearchProfile({ cadence: "weekly", variant: "healthcare" });
  const cnEvents = Array.isArray(digest.cnEvents) ? digest.cnEvents : [];
  const overseasEvents = Array.isArray(digest.overseasEvents) ? digest.overseasEvents : [];
  const eventLines = [...cnEvents, ...overseasEvents].map(formatEventForPrompt).join("\n\n");
  return [
    "请基于以下一周内中国和海外库里的医疗健康融资公司，生成中文 Markdown 医疗行业周报。",
    "",
    "重要限制：",
    "- 这是医疗行业周报，只分析输入中的医疗健康相关公司。",
    "- 不要从零发现本周融资事件；只能基于输入事件做分析。",
    "- 不要用补充搜索结果新增融资公司、融资金额、融资轮次或投资方；如补充信息与输入事件冲突，只能列入风险与待核验信息。",
    "- 可以补充医疗行业背景、监管、支付方、临床、商业化和资本市场上下文，但必须提供来源 URL。",
    "- 无法公开确认的信息标记为「待核验」。",
    "- 不要把单家公司融资新闻直接当成医疗行业规模证据。",
    "",
    "目标：",
    "1. 遵循系统给出的固定投资分析框架，先从多笔融资中归纳产品形态、技术路线、临床阶段、付费方、监管路径和资本行为的共性，再分析资本结构、因果链、商业机制和价值链变化。",
    "2. 按行业阶段、价值链、技术路线、临床/监管/支付和商业化证据组织分析；中国与海外是对照维度，不是两份公司名单。",
    "3. 比较国内与海外医疗投资偏好、商业化路径、监管/支付差异和风险。",
    "4. 只选择能够证明、反驳或限定核心论点的代表公司，说明其证据角色，不写逐家公司尽调模板。",
    "5. 所有判断必须引用输入中的公司、融资事件或公开来源。",
    "6. 对结构化投资主题开展定向行业研究，逐项给出「确认」「待观察」或「不支持」，说明 Why now、临床/监管/支付约束、价值链位置、反向信号和证伪条件。",
    "7. 没有历史基线或外部证据时只能称为候选新方向，不得把单周样本集中写成已形成趋势。",
    "8. 不得生成下周跟踪清单、投资经理任务或逐家公司重复的待验证事项。",
    "",
    "必须包含以下一级标题，标题文本必须完全一致：",
    ...profile.headings.map((heading) => `# ${heading}`),
    "",
    `日期范围：${digest.from || ""} 至 ${digest.to || ""}`,
    "",
    formatIndustryResearchContextForPrompt(digest),
    "",
    "以下是中国医疗融资公司候选：",
    "",
    formatEventGroupForPrompt(cnEvents) || "本周暂无足够中国医疗融资事件。",
    "",
    "以下是海外医疗融资公司候选：",
    "",
    formatEventGroupForPrompt(overseasEvents) || "本周暂无足够海外医疗融资事件。",
    "",
    "以下是系统聚合的医疗专题方向：",
    "",
    formatThematicSectionsForPrompt(digest.thematicSections) || "本周暂无足够医疗专题方向。",
    "",
    "以下是系统从融资事件生成的投资分析计划：",
    "",
    formatInvestmentThemesForPrompt(digest.investmentThemes) || "投资主题分析暂不可用；不得据此编造趋势。",
    "",
    "以下是系统聚合的医疗活跃投资机构：",
    "",
    formatInvestorActivityForPrompt(digest.investorActivity) || "本周暂无足够医疗投资机构统计。",
    "",
    "以下是医疗趋势快照和关键信号：",
    "",
    formatTrendSnapshotForPrompt(digest.trendSnapshot) || "本周暂无医疗趋势快照。",
    "",
    formatSignalAlertsForPrompt(digest.signalAlerts) || "本周暂无医疗关键信号。",
    "",
    "以下是完整结构化医疗融资事件，仅用于交叉核验，不要新增输入以外的融资事件：",
    "",
    eventLines || "本周暂无足够结构化医疗融资事件。"
  ].join("\n");
}

module.exports = {
  buildHealthcareWeeklyFinancingResearchPrompt
};
