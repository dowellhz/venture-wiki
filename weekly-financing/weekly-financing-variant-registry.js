"use strict";

const AI_RESEARCH_HEADINGS = Object.freeze([
  "本周投资简报",
  "市场温度计",
  "投资判断跟踪器",
  "主题深挖",
  "公司雷达",
  "国内外资本与商业化对照",
  "下周观察指标",
  "数据偏差与待核验",
  "事件与来源附录"
]);

const VARIANTS = Object.freeze({
  compare: Object.freeze({
    key: "compare",
    aliases: ["compare", "comparison", "all"],
    region: "all",
    entryTitle: "国内与海外对照",
    digestTitle: "国内与海外投融资对照",
    fallbackTitle: "国内与海外融资重点公司更新",
    preheader: "本周国内与海外重点融资公司、热点行业和投资对照。",
    includePublishedUsCompanyRecords: false
  }),
  cn: Object.freeze({
    key: "cn",
    aliases: ["cn", "china"],
    region: "cn",
    entryTitle: "中国速递",
    digestTitle: "中国投融资观察",
    fallbackTitle: "中国融资重点公司更新",
    preheader: "本周中国重点融资公司、热点行业和投资观察。",
    includePublishedUsCompanyRecords: false
  }),
  overseas: Object.freeze({
    key: "overseas",
    aliases: ["overseas", "us", "usa"],
    region: "overseas",
    entryTitle: "海外速递",
    digestTitle: "海外投融资观察",
    fallbackTitle: "海外融资重点公司更新",
    preheader: "本周海外重点融资公司、热点行业和投资观察。",
    includePublishedUsCompanyRecords: false
  }),
  healthcare: Object.freeze({
    key: "healthcare",
    aliases: ["healthcare", "health", "medical", "medtech", "bio", "biotech", "医疗", "医疗健康"],
    region: "all",
    entryTitle: "医疗行业周报",
    digestTitle: "医疗行业周报",
    fallbackTitle: "国内与海外医疗健康融资公司更新",
    preheader: "本周国内与海外医疗健康融资公司、细分赛道和投资观察。",
    includePublishedUsCompanyRecords: true
  }),
  ai: Object.freeze({
    key: "ai",
    aliases: ["ai", "artificial-intelligence", "人工智能", "人工智能周报", "ai-weekly"],
    region: "all",
    entryTitle: "AI 行业周报",
    digestTitle: "AI 行业周报",
    fallbackTitle: "国内与海外 AI 融资公司更新",
    preheader: "本周国内与海外 AI 融资公司、技术路线和商业化信号。",
    includePublishedUsCompanyRecords: true,
    researchHeadings: AI_RESEARCH_HEADINGS
  })
});

const ALIAS_TO_KEY = new Map(Object.values(VARIANTS)
  .flatMap((variant) => variant.aliases.map((alias) => [alias, variant.key])));

function normalizeWeeklyFinancingVariant(value = "compare") {
  return ALIAS_TO_KEY.get(String(value || "compare").trim().toLowerCase()) || "compare";
}

function getWeeklyFinancingVariant(value = "compare") {
  return VARIANTS[normalizeWeeklyFinancingVariant(value)];
}

function listScheduledWeeklyFinancingVariants() {
  return ["cn", "overseas", "compare", "healthcare", "ai"];
}

module.exports = {
  AI_RESEARCH_HEADINGS,
  getWeeklyFinancingVariant,
  listScheduledWeeklyFinancingVariants,
  normalizeWeeklyFinancingVariant
};
