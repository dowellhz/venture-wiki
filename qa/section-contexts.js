const {
  buildArchiveKeywordContexts,
  buildArchiveKeywords,
  buildSourceKeywordContexts
} = require("./source-contexts.js");
const { dedupeContexts } = require("./retrieval-strategy.js");

const SECTION_RETRIEVAL_RULES = [
  { section: "CEO", triggers: /CEO|首席执行官|负责人|总经理/i, keywords: ["CEO", "首席执行官", "总经理", "负责人", "创始人兼CEO"] },
  { section: "创始团队", triggers: /创始|团队|高管|管理层|管理層/i, keywords: ["创始人", "联合创始人", "创始团队", "高管", "核心团队", "管理层", "管理層"] },
  { section: "融资历史", triggers: /融资|投资|股东|股東|持股|股份|估值|pre-?a|a轮|a輪/i, keywords: ["融资", "投资方", "股东", "股東", "持股", "股份", "估值", "A轮", "A輪", "编纂前投资者", "編纂前投資者"] },
  { section: "本轮融资", triggers: /本轮|本次|计划融资|IPO|上市|募资|募集资金/i, keywords: ["本轮融资", "本次融资", "IPO", "上市", "募集资金", "募投项目", "发行"] },
  { section: "财务与经营数据", triggers: /财务|经营|收入|营收|利润|毛利|现金流|订单|GMV|ARR|销售数据/i, keywords: ["财务", "经营数据", "收入", "营收", "利润", "毛利率", "现金流", "订单", "GMV", "ARR"] },
  { section: "客户与案例", triggers: /客户|客戶|案例|供应商|供應商|销售/i, keywords: ["客户", "客戶", "主要客户", "主要客戶", "前五大客户", "前五大客戶", "供应商", "供應商", "销售"] },
  { section: "核心业务", triggers: /业务|产品|服务|技术|平台|系统/i, keywords: ["核心业务", "主营业务", "产品", "服务", "平台", "系统", "解决方案"] },
  { section: "商业模式", triggers: /商业模式|收入来源|定价|收费|成本|盈利/i, keywords: ["商业模式", "收入来源", "定价", "收费", "成本结构", "盈利"] },
  { section: "竞争对手", triggers: /竞争|竞品|对手|格局|玩家/i, keywords: ["竞争格局", "竞争对手", "竞品", "主要玩家", "参与者"] },
  { section: "风险与问题", triggers: /风险|问题|挑战|不确定|投诉|失败/i, keywords: ["风险", "问题", "挑战", "不确定", "投诉", "失败"] },
  { section: "观点", triggers: /分析|判断|建议|观点|机会|胜负手/i, keywords: ["分析", "判断", "建议", "观点", "机会", "胜负手", "关键观察指标"] }
];

function buildSectionKeywordContexts(entry, state, question, sourceIds, strategy) {
  const rules = selectSectionRetrievalRules(question);
  if (!rules.length) return [];
  const contexts = [];
  for (const rule of rules) {
    const sectionText = String(entry.sections?.[rule.section] || "").trim();
    if (sectionText) {
      contexts.push({
        id: "section-" + entry.id + "-" + rule.section,
        entryTitle: entry.title,
        sourceId: "",
        sourceTitle: "Wiki栏目/" + rule.section,
        retrievalMethod: "section",
        sourceType: "wiki",
        text: sectionText.slice(0, 2200),
        score: 34
      });
    }
    contexts.push(...buildSourceKeywordContexts(entry, state, rule.keywords.join(" "), sourceIds, {
      idPrefix: "section-source-" + rule.section,
      sourceTitleSuffix: "栏目检索/" + rule.section,
      maxContexts: 3,
      scoreBase: 32,
      strategy
    }));
  }
  return dedupeContexts(contexts).slice(0, 8);
}

function buildSecondPassKeywordContexts(entry, state, question, sourceIds) {
  const keywords = buildSecondPassKeywords(question);
  return [
    ...buildSourceKeywordContexts(entry, state, question, sourceIds, {
      keywords,
      idPrefix: "second-pass-source",
      sourceTitleSuffix: "二次扩展全文",
      maxContexts: 8,
      scoreBase: 30
    }),
    ...buildArchiveKeywordContexts(entry, state, keywords.join(" "), sourceIds).map((context) => ({
      ...context,
      id: context.id.replace(/^archive-/, "second-pass-archive-"),
      sourceTitle: context.sourceTitle.replace("归档原文", "二次扩展归档"),
      score: context.score + 4
    }))
  ].sort((a, b) => b.score - a.score).slice(0, 8);
}

function selectSectionRetrievalRules(question) {
  const text = String(question || "");
  return SECTION_RETRIEVAL_RULES.filter((rule) => rule.triggers.test(text)).slice(0, 4);
}

function buildSecondPassKeywords(question) {
  const keywords = new Set(buildArchiveKeywords(question));
  for (const rule of selectSectionRetrievalRules(question)) {
    rule.keywords.forEach((keyword) => keywords.add(keyword));
  }
  if (!keywords.size) {
    ["公司", "业务", "产品", "融资", "客户", "收入", "风险", "竞争", "团队"].forEach((keyword) => keywords.add(keyword));
  }
  return Array.from(keywords).slice(0, 48);
}

module.exports = {
  buildSecondPassKeywordContexts,
  buildSectionKeywordContexts
};
