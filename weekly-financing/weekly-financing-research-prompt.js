"use strict";

const {
  formatEarlyStageThemesForPrompt,
  formatEventForPrompt,
  formatEventGroupForPrompt,
  formatInvestorActivityForPrompt,
  formatIndustryResearchContextForPrompt,
  formatInvestmentThemesForPrompt,
  formatSignalAlertsForPrompt,
  formatThematicSectionsForPrompt,
  formatTrendSnapshotForPrompt
} = require("./weekly-financing-research-prompt-formatters.js");
const {
  buildHealthcareWeeklyFinancingResearchPrompt
} = require("./weekly-financing-healthcare-research-prompt.js");
const {
  buildAiWeeklyFinancingResearchPrompt
} = require("./weekly-financing-ai-research-prompt.js");
const { normalizeReportVariant, normalizeWeeklyDigestRegion } = require("./weekly-financing-region.js");
const { getIndustryResearchProfile } = require("../financing-analysis/public.js");

function buildWeeklyFinancingResearchPrompt(digest = {}) {
  digest = normalizeWeeklyDigestRegion(digest);
  if (isAiDigest(digest)) return buildAiWeeklyFinancingResearchPrompt(digest);
  if (isHealthcareDigest(digest)) return buildHealthcareWeeklyFinancingResearchPrompt(digest);
  if (isOverseasOnlyDigest(digest)) return buildOverseasWeeklyFinancingResearchPrompt(digest);
  if (isCnOnlyDigest(digest)) return buildCnWeeklyFinancingResearchPrompt(digest);
  return buildCompareWeeklyFinancingResearchPrompt(digest);
}

function buildCompareWeeklyFinancingResearchPrompt(digest = {}) {
  const profile = getIndustryResearchProfile({ cadence: "weekly", variant: "compare" });
  const events = [
    ...(Array.isArray(digest.cnEvents) ? digest.cnEvents : []),
    ...(Array.isArray(digest.overseasEvents) ? digest.overseasEvents : [])
  ];
  const eventLines = events.map(formatEventForPrompt).join("\n\n");
  const overseasTopAmountLines = formatEventGroupForPrompt(digest.overseasTopAmountEvents);
  const cnTopAmountLines = formatEventGroupForPrompt(digest.cnTopAmountEvents);
  const overseasEarlyStageLines = formatEventGroupForPrompt(digest.overseasEarlyStageEvents);
  const cnEarlyStageLines = formatEventGroupForPrompt(digest.cnEarlyStageEvents);
  const thematicLines = formatThematicSectionsForPrompt(digest.thematicSections);
  const investorLines = formatInvestorActivityForPrompt(digest.investorActivity);
  const earlyThemeLines = formatEarlyStageThemesForPrompt(digest.earlyStageThemes);
  const trendLines = formatTrendSnapshotForPrompt(digest.trendSnapshot);
  const signalLines = formatSignalAlertsForPrompt(digest.signalAlerts);
  const investmentThemeLines = formatInvestmentThemesForPrompt(digest.investmentThemes);
  return [
    "请基于以下国内与海外投融资事件，生成中文 Markdown 深度研究报告。",
    "",
    "重要限制：",
    "- 不要从零发现本周融资事件；只能基于输入事件做分析。",
    "- 大额融资 Top10 已由系统按标准化人民币金额降序排序；报告必须保持输入顺序和排名，不要自行重排。",
    "- 可以补充行业背景、投资机构背景和市场上下文，但必须提供来源 URL。",
    "- 不要用补充搜索结果新增融资公司、融资金额、融资轮次或投资方；如补充信息与输入事件冲突，只能列入风险与待核验信息。",
    "- 无法公开确认的信息标记为「待核验」。",
    "- 风险与待核验信息只列来源缺失、融资金额/轮次冲突、投资方未披露等实质风险；不要把单纯业务线索为空列入待核验。",
    "- 不要把单家公司融资新闻直接当成行业规模证据。",
    "- 不得生成下周跟踪清单、投资经理任务或逐家公司重复的待验证事项。",
    "",
    "目标：",
    "1. 先给出本周相对历史基线真正发生变化的资本信号，不按公司池逐家展开。",
    "2. 区分结构性变化与单笔大额融资造成的异常；披露不完整时只讨论事件数和披露率。",
    "3. Seed/A 轮作为早期资本结构独立分析，公司只作为验证、反驳或限定判断的证据。",
    "4. 必须使用输入中的专题方向、活跃投资机构、趋势快照和关键信号，但可以在有来源时补充背景。",
    "5. 对国内与海外做同口径的资本结构对照；不可比时明确说明，不拼凑排名。",
    "6. 所有判断必须引用输入中的公司、融资事件或公开来源。",
    "7. 先验证系统归纳的跨事件融资共性，再解释资本趋势、Why now、价值链位置、反向信号和证伪条件；没有历史基线时只能称为候选方向。",
    "",
    "必须包含以下一级标题，标题文本必须完全一致：",
    ...profile.headings.map((heading) => `# ${heading}`),
    "",
    `日期范围：${digest.from || ""} 至 ${digest.to || ""}`,
    "",
    formatIndustryResearchContextForPrompt(digest),
    "",
    "以下是海外大额融资候选（按金额排序，最多 10 家）：",
    "",
    overseasTopAmountLines || "本周暂无足够海外大额融资事件。",
    "",
    "以下是中国大额融资候选（按金额排序，最多 10 家）：",
    "",
    cnTopAmountLines || "本周暂无足够中国大额融资事件。",
    "",
    "以下是海外 Seed/A 轮候选（最多 10 家）：",
    "",
    overseasEarlyStageLines || "本周暂无足够海外早期融资事件。",
    "",
    "以下是中国 Seed/A 轮候选（最多 10 家）：",
    "",
    cnEarlyStageLines || "本周暂无足够中国早期融资事件。",
    "",
    "以下是系统聚合的专题方向：",
    "",
    thematicLines || "本周暂无足够专题方向。",
    "",
    "以下是系统聚合的活跃投资机构：",
    "",
    investorLines || "本周暂无足够投资机构统计。",
    "",
    "以下是系统聚合的早期创业主题：",
    "",
    earlyThemeLines || "本周暂无足够早期创业主题。",
    "",
    "以下是趋势快照和关键信号：",
    "",
    trendLines || "本周暂无趋势快照。",
    "",
    signalLines || "本周暂无关键信号。",
    "",
    "以下是系统生成的投资分析计划：",
    "",
    investmentThemeLines || "投资主题分析暂不可用；不得据此编造趋势。",
    "",
    "以下是完整结构化融资事件，仅用于交叉核验，不要新增输入以外的融资事件：",
    "",
    eventLines || "本周暂无足够结构化融资事件。"
  ].join("\n");
}

function buildOverseasWeeklyFinancingResearchPrompt(digest = {}) {
  const profile = getIndustryResearchProfile({ cadence: "weekly", variant: "overseas" });
  const events = Array.isArray(digest.overseasEvents) ? digest.overseasEvents : [];
  const eventLines = events.map(formatEventForPrompt).join("\n\n");
  const overseasTopAmountLines = formatEventGroupForPrompt(digest.overseasTopAmountEvents);
  const overseasEarlyStageLines = formatEventGroupForPrompt(digest.overseasEarlyStageEvents);
  const thematicLines = formatThematicSectionsForPrompt(digest.thematicSections);
  const investorLines = formatInvestorActivityForPrompt(digest.investorActivity);
  const earlyThemeLines = formatEarlyStageThemesForPrompt(digest.earlyStageThemes);
  const trendLines = formatTrendSnapshotForPrompt(digest.trendSnapshot);
  const signalLines = formatSignalAlertsForPrompt(digest.signalAlerts);
  const investmentThemeLines = formatInvestmentThemesForPrompt(digest.investmentThemes);
  return [
    "请基于以下海外投融资事件，生成中文 Markdown 深度研究报告。",
    "",
    "重要限制：",
    "- 这是海外公司周报，只分析海外公司，不要生成中国公司、中国大额融资或中国 Seed/A 轮章节。",
    "- 不要从零发现本周融资事件；只能基于输入事件做分析。",
    "- 大额融资 Top10 已由系统按标准化人民币金额降序排序；报告必须保持输入顺序和排名，不要自行重排。",
    "- 可以补充行业背景、投资机构背景和市场上下文，但必须提供来源 URL。",
    "- 不要用补充搜索结果新增融资公司、融资金额、融资轮次或投资方；如补充信息与输入事件冲突，只能列入风险与待核验信息。",
    "- 无法公开确认的信息标记为「待核验」。",
    "- 风险与待核验信息只列来源缺失、融资金额/轮次冲突、投资方未披露等实质风险；不要把单纯业务线索为空列入待核验。",
    "- 不要把单家公司融资新闻直接当成行业规模证据。",
    "- 不得生成下周跟踪清单、投资经理任务或逐家公司重复的待验证事项。",
    "",
    "目标：",
    "1. 先给出本周相对历史基线真正发生变化的海外资本信号，不按公司逐家展开。",
    "2. 区分结构性资本变化与单笔大额融资造成的异常。",
    "3. Seed/A 轮作为早期资本结构独立分析，公司只作为判断证据。",
    "4. 必须使用输入中的专题方向、活跃投资机构、趋势快照和关键信号，但可以在有来源时补充背景。",
    "5. 最后做海外投资趋势分析，必须比较大额资金和早期创业两个层面。",
    "6. 所有判断必须引用输入中的公司、融资事件或公开来源。",
    "7. 先验证系统归纳的跨事件融资共性，再解释资本趋势、Why now、价值链位置、反向信号和证伪条件；没有历史基线时只能称为候选方向。",
    "",
    "必须包含以下一级标题，标题文本必须完全一致：",
    ...profile.headings.map((heading) => `# ${heading}`),
    "",
    `日期范围：${digest.from || ""} 至 ${digest.to || ""}`,
    "",
    formatIndustryResearchContextForPrompt(digest),
    "",
    "以下是海外大额融资候选（按金额排序，最多 10 家）：",
    "",
    overseasTopAmountLines || "本周暂无足够海外大额融资事件。",
    "",
    "以下是海外 Seed/A 轮候选（最多 10 家）：",
    "",
    overseasEarlyStageLines || "本周暂无足够海外早期融资事件。",
    "",
    "以下是系统聚合的海外专题方向：",
    "",
    thematicLines || "本周暂无足够海外专题方向。",
    "",
    "以下是系统聚合的海外活跃投资机构：",
    "",
    investorLines || "本周暂无足够海外投资机构统计。",
    "",
    "以下是系统聚合的海外早期创业主题：",
    "",
    earlyThemeLines || "本周暂无足够海外早期创业主题。",
    "",
    "以下是海外趋势快照和关键信号：",
    "",
    trendLines || "本周暂无海外趋势快照。",
    "",
    signalLines || "本周暂无海外关键信号。",
    "",
    "以下是系统生成的海外投资分析计划：",
    "",
    investmentThemeLines || "投资主题分析暂不可用；不得据此编造趋势。",
    "",
    "以下是完整结构化海外融资事件，仅用于交叉核验，不要新增输入以外的融资事件：",
    "",
    eventLines || "本周暂无足够结构化海外融资事件。"
  ].join("\n");
}

function buildCnWeeklyFinancingResearchPrompt(digest = {}) {
  const profile = getIndustryResearchProfile({ cadence: "weekly", variant: "cn" });
  const events = Array.isArray(digest.cnEvents) ? digest.cnEvents : [];
  const eventLines = events.map(formatEventForPrompt).join("\n\n");
  const cnTopAmountLines = formatEventGroupForPrompt(digest.cnTopAmountEvents);
  const cnEarlyStageLines = formatEventGroupForPrompt(digest.cnEarlyStageEvents);
  const thematicLines = formatThematicSectionsForPrompt(digest.thematicSections);
  const investorLines = formatInvestorActivityForPrompt(digest.investorActivity);
  const earlyThemeLines = formatEarlyStageThemesForPrompt(digest.earlyStageThemes);
  const trendLines = formatTrendSnapshotForPrompt(digest.trendSnapshot);
  const signalLines = formatSignalAlertsForPrompt(digest.signalAlerts);
  const investmentThemeLines = formatInvestmentThemesForPrompt(digest.investmentThemes);
  return [
    "请基于以下中国投融资事件，生成中文 Markdown 深度研究报告。",
    "",
    "重要限制：",
    "- 这是中国公司周报，只分析中国公司，不要生成海外公司、海外大额融资或海外 Seed/A 轮章节。",
    "- 不要从零发现本周融资事件；只能基于输入事件做分析。",
    "- 大额融资 Top10 已由系统按标准化人民币金额降序排序；报告必须保持输入顺序和排名，不要自行重排。",
    "- 可以补充行业背景、投资机构背景和市场上下文，但必须提供来源 URL。",
    "- 不要用补充搜索结果新增融资公司、融资金额、融资轮次或投资方；如补充信息与输入事件冲突，只能列入风险与待核验信息。",
    "- 无法公开确认的信息标记为「待核验」。",
    "- 风险与待核验信息只列来源缺失、融资金额/轮次冲突、投资方未披露等实质风险；不要把单纯业务线索为空列入待核验。",
    "- 不要把单家公司融资新闻直接当成行业规模证据。",
    "- 不得生成下周跟踪清单、投资经理任务或逐家公司重复的待验证事项。",
    "",
    "目标：",
    "1. 先给出本周相对历史基线真正发生变化的中国资本信号，不按公司逐家展开。",
    "2. 区分结构性资本变化与单笔大额融资造成的异常。",
    "3. Seed/A 轮作为早期资本结构独立分析，公司只作为判断证据。",
    "4. 必须使用输入中的专题方向、活跃投资机构、趋势快照和关键信号，但可以在有来源时补充背景。",
    "5. 最后做中国投资趋势分析，必须比较大额资金和早期创业两个层面。",
    "6. 所有判断必须引用输入中的公司、融资事件或公开来源。",
    "7. 先验证系统归纳的跨事件融资共性，再解释资本趋势、Why now、价值链位置、反向信号和证伪条件；没有历史基线时只能称为候选方向。",
    "",
    "必须包含以下一级标题，标题文本必须完全一致：",
    ...profile.headings.map((heading) => `# ${heading}`),
    "",
    `日期范围：${digest.from || ""} 至 ${digest.to || ""}`,
    "",
    formatIndustryResearchContextForPrompt(digest),
    "",
    "以下是中国大额融资候选（按金额排序，最多 10 家）：",
    "",
    cnTopAmountLines || "本周暂无足够中国大额融资事件。",
    "",
    "以下是中国 Seed/A 轮候选（最多 10 家）：",
    "",
    cnEarlyStageLines || "本周暂无足够中国早期融资事件。",
    "",
    "以下是系统聚合的中国专题方向：",
    "",
    thematicLines || "本周暂无足够中国专题方向。",
    "",
    "以下是系统聚合的中国活跃投资机构：",
    "",
    investorLines || "本周暂无足够中国投资机构统计。",
    "",
    "以下是系统聚合的中国早期创业主题：",
    "",
    earlyThemeLines || "本周暂无足够中国早期创业主题。",
    "",
    "以下是中国趋势快照和关键信号：",
    "",
    trendLines || "本周暂无中国趋势快照。",
    "",
    signalLines || "本周暂无中国关键信号。",
    "",
    "以下是系统生成的中国投资分析计划：",
    "",
    investmentThemeLines || "投资主题分析暂不可用；不得据此编造趋势。",
    "",
    "以下是完整结构化中国融资事件，仅用于交叉核验，不要新增输入以外的融资事件：",
    "",
    eventLines || "本周暂无足够结构化中国融资事件。"
  ].join("\n");
}

function isOverseasOnlyDigest(digest = {}) {
  return normalizeReportVariantForResearch(digest) === "overseas";
}

function isCnOnlyDigest(digest = {}) {
  return normalizeReportVariantForResearch(digest) === "cn";
}

function isHealthcareDigest(digest = {}) {
  return normalizeReportVariantForResearch(digest) === "healthcare";
}

function isAiDigest(digest = {}) {
  return normalizeReportVariantForResearch(digest) === "ai";
}

function normalizeReportVariantForResearch(value = {}) {
  const raw = typeof value === "string" ? value : (value.variant || value.reportVariant || value.region || "");
  return normalizeReportVariant(raw);
}

module.exports = {
  buildWeeklyFinancingResearchPrompt
};
