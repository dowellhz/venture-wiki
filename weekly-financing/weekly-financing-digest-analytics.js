"use strict";

const { eventRankScore, parseFinancingAmountCny } = require("./weekly-financing-data-service.js");
const {
  compareKeyCompanyEvents,
  isEarlyStageRound,
  normalizeIndustry
} = require("./weekly-financing-digest-selection.js");
const { describeRegions, formatCnyAmount } = require("./weekly-financing-digest-signals.js");

function buildIndustryGroups(events = []) {
  const groups = new Map();
  for (const event of events) {
    const key = normalizeIndustry(event.industry || event.tags?.[0] || "未分类");
    if (!groups.has(key)) groups.set(key, { name: key, events: [] });
    groups.get(key).events.push(event);
  }
  return Array.from(groups.values())
    .map((group) => ({ ...group, events: group.events.sort((a, b) => eventRankScore(b) - eventRankScore(a)) }))
    .sort((a, b) => b.events.length - a.events.length || eventRankScore(b.events[0]) - eventRankScore(a.events[0]));
}

function rankIndustries(events = []) {
  return buildIndustryGroups(events).map((group) => ({
    name: group.name,
    count: group.events.length,
    score: group.events.reduce((sum, event) => sum + eventRankScore(event), 0)
  })).sort((a, b) => b.count - a.count || b.score - a.score);
}

function buildThematicSections(events = [], { variant = "compare", limit = 6 } = {}) {
  return buildIndustryGroups(events)
    .slice(0, Math.max(1, Number(limit) || 6))
    .map((group) => {
      const topEvents = group.events.slice(0, 5);
      const amount = group.events.reduce((sum, event) => sum + parseFinancingAmountCny(event.financingAmount), 0);
      const earlyCount = group.events.filter((event) => isEarlyStageRound(event.financingRound)).length;
      const regions = Array.from(new Set(group.events.map((event) => event.region).filter(Boolean)));
      return {
        name: group.name,
        count: group.events.length,
        regions,
        disclosedAmountCny: amount,
        earlyStageCount: earlyCount,
        companies: topEvents.map(compactThemeCompany),
        takeaway: buildThemeTakeaway(group, { variant, amount, earlyCount })
      };
    });
}

function compactThemeCompany(event = {}) {
  return {
    companyName: event.displayName || event.companyName || "",
    region: event.region || "",
    financingRound: event.financingRound || "",
    financingAmount: event.financingAmount || "",
    summary: event.summary || ""
  };
}

function buildThemeTakeaway(group = {}, { variant = "compare", amount = 0, earlyCount = 0 } = {}) {
  const regionText = variant === "overseas" ? "海外" : variant === "cn" ? "中国" : describeRegions(group.events || []);
  const amountText = amount > 0 ? `披露金额约${formatCnyAmount(amount)}` : "披露金额有限";
  const earlyText = earlyCount ? `其中 ${earlyCount} 起为早期融资` : "以中后期或轮次未披露事件为主";
  return `${group.name} 本周在${regionText}出现 ${group.events?.length || 0} 起融资，${amountText}，${earlyText}。`;
}

function buildInvestorActivity(events = [], { limit = 10 } = {}) {
  const investors = new Map();
  for (const event of events) {
    for (const investor of normalizeInvestors(event.investors)) {
      if (!investors.has(investor)) {
        investors.set(investor, {
          name: investor,
          count: 0,
          regions: new Set(),
          industries: new Set(),
          stages: new Set(),
          companies: []
        });
      }
      const item = investors.get(investor);
      item.count += 1;
      if (event.region) item.regions.add(event.region);
      if (event.industry) item.industries.add(normalizeIndustry(event.industry));
      if (event.financingRound) item.stages.add(event.financingRound);
      item.companies.push(event.displayName || event.companyName || "");
    }
  }
  return Array.from(investors.values())
    .map((item) => ({
      ...item,
      regions: Array.from(item.regions),
      industries: Array.from(item.industries).slice(0, 5),
      stages: Array.from(item.stages).slice(0, 5),
      companies: Array.from(new Set(item.companies.filter(Boolean))).slice(0, 6)
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, Math.max(1, Number(limit) || 10));
}

function normalizeInvestors(investors = []) {
  const values = Array.isArray(investors) ? investors : String(investors || "").split(/[、,，;；]/u);
  return values
    .map((value) => String(value || "").trim())
    .filter((value) => value && !/未披露|undisclosed|unknown|待核验/i.test(value));
}

function buildEarlyStageThemes(events = [], { limit = 8 } = {}) {
  const groups = new Map();
  for (const event of events) {
    const theme = classifyEarlyStageTheme(event);
    if (!groups.has(theme)) groups.set(theme, { name: theme, events: [] });
    groups.get(theme).events.push(event);
  }
  return Array.from(groups.values())
    .map((group) => ({
      name: group.name,
      count: group.events.length,
      companies: group.events.sort(compareKeyCompanyEvents).slice(0, 6).map(compactThemeCompany),
      takeaway: buildEarlyStageThemeTakeaway(group)
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, Math.max(1, Number(limit) || 8));
}

function classifyEarlyStageTheme(event = {}) {
  const text = [
    event.industry,
    event.summary,
    event.business,
    event.whyItMatters,
    ...(Array.isArray(event.tags) ? event.tags : [])
  ].filter(Boolean).join(" ");
  if (/agent|workflow|工作流|智能体|自动化/i.test(text)) return "AI Agent / 工作流";
  if (/infra|infrastructure|developer|devtool|平台|工具|部署|模型|数据|算力|GPU/i.test(text)) return "AI 基础设施 / 开发者工具";
  if (/robot|机器人|具身|自动驾驶|autonomous/i.test(text)) return "机器人 / 自动化";
  if (/health|bio|medical|clinical|医疗|生物|药|临床/i.test(text)) return "医疗健康 / 生命科学";
  if (/climate|energy|battery|carbon|能源|电池|气候|储能/i.test(text)) return "气候科技 / 能源";
  if (/semiconductor|chip|芯片|半导体/i.test(text)) return "半导体 / 硬科技";
  return normalizeIndustry(event.industry || "其他早期方向");
}

function buildEarlyStageThemeTakeaway(group = {}) {
  const rounds = Array.from(new Set((group.events || []).map((event) => event.financingRound).filter(Boolean))).slice(0, 3);
  const companies = (group.events || []).slice(0, 3).map((event) => event.displayName || event.companyName).filter(Boolean);
  return `${group.name} 出现 ${group.events?.length || 0} 起早期融资${rounds.length ? `，轮次包括 ${rounds.join("、")}` : ""}${companies.length ? `，代表公司包括 ${companies.join("、")}` : ""}。`;
}

module.exports = {
  buildEarlyStageThemes,
  buildIndustryGroups,
  buildInvestorActivity,
  buildThematicSections,
  rankIndustries
};
