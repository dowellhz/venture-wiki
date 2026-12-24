"use strict";

const { Result } = require("../shared/result.js");
const {
  getRequiredWeeklyResearchHeadings
} = require("./weekly-financing-research-quality.js");
const {
  getWeeklyFinancingVariant
} = require("./weekly-financing-variant-registry.js");
const {
  collectWeeklyFinancingEntityIsolations,
  getWeeklyFinancingCompanyIdentity
} = require("./weekly-financing-entity-isolation-service.js");

function createWeeklyFinancingReportRepairService({
  modelTextGenerationService = null
} = {}) {
  function isEnabled() {
    return Boolean(modelTextGenerationService?.isEnabled?.() && modelTextGenerationService?.generateText);
  }

  async function repairReport(input = {}, context = {}) {
    const variant = getWeeklyFinancingVariant(input.digest?.variant);
    if (!isEnabled()) return Result.fail(`${variant.entryTitle}定点改写模型不可用`);
    const generated = await modelTextGenerationService.generateText({
      label: `${variant.entryTitle}定点改写`,
      operation: "weekly_financing_report_repair",
      prompt: buildWeeklyResearchRepairPrompt(input),
      timeoutMs: 6 * 60 * 1000,
      maxTokens: 20000,
      maxAttempts: 2,
      temperature: 0.1,
      usageType: "融资周报",
      auditMeta: {
        digestId: input.digest?.id || "",
        isolatedEntityCount: Array.isArray(input.isolatedEntities) ? input.isolatedEntities.length : 0,
        contentIssueCount: Array.isArray(input.factAudit?.contentIssues) ? input.factAudit.contentIssues.length : 0
      }
    }, context);
    if (!generated.ok) return generated;
    const report = stripMarkdownFence(generated.text);
    if (!report) return Result.fail(`${variant.entryTitle}定点改写未返回正文`);
    return Result.ok({
      report,
      assistantId: `text-repair:${generated.model || "configured-model"}`,
      sources: Array.isArray(input.sources) ? input.sources : [],
      model: generated.model || "",
      usage: generated.usage || {}
    });
  }

  return { isEnabled, repairReport, repairAiReport: repairReport };
}

function buildWeeklyResearchRepairPrompt({
  digest = {},
  report = "",
  quality = {},
  factAudit = {},
  isolatedEntities = [],
  sources = []
} = {}) {
  const variant = getWeeklyFinancingVariant(digest.variant);
  const requiredHeadings = getRequiredWeeklyResearchHeadings({ variant: variant.key });
  const events = [
    ...(digest.cnEvents || []),
    ...(digest.overseasEvents || [])
  ];
  const quarantinedEntities = mergeEntityIsolations(
    isolatedEntities,
    collectWeeklyFinancingEntityIsolations(events, factAudit?.blockingIssues)
  );
  const quarantinedNames = new Set(quarantinedEntities.map((item) => item.identity));
  const allowedEvents = events
    .filter((event) => !quarantinedNames.has(getWeeklyFinancingCompanyIdentity(event.companyName || event.displayName)))
    .map(projectEventForRepair);
  const allowedCompanies = allowedEvents.map((event) => event.companyName).filter(Boolean);
  const quarantineInstructions = quarantinedEntities.map((item) => [
    `- ${item.companyName}：${item.reason || "融资事实无法安全确认"}`,
    item.sourceUrls?.length ? `  关联 URL（只用于定位删除，不得出现在输出）：${item.sourceUrls.join("、")}` : ""
  ].filter(Boolean).join("\n"));
  return [
    `你是${variant.entryTitle}编辑。基于已经完成检索的原报告做定点改写，直接输出完整 Markdown，不重新规划研究、不新增事实。`,
    "目标是保住原报告中已经检索得到的行业证据、来源、规律和投资启发，只修正明确事实冲突并删除没有信息增量的废话。",
    "投资结论允许是可能不正确的判断；不要因为结论大胆、不确定或不是来源原话而删除。事实要有来源，判断要有因果链、价值捕获逻辑和可反驳条件。",
    "如果 insight 评分偏低，只做一次定点增强：保留原判断，将其明确标为分析假设，并补齐观察、解释、价值捕获、投资含义和证伪条件；不得把它改写成确定融资事实。",
    "低分 insight 增强失败时保留原文和 warning，不得删除观点、返回空稿或阻止报告发布。",
    "不要把报告改成公司新闻摘要、通用尽调清单或风险提示合集。战略群组与公司证据只保留最能验证、反驳或限定行业判断的公司，不要逐家公司重复客户、收入、留存、毛利、竞争壁垒仍需验证。",
    "删除或改写以下低价值模式：只说关注某方向、持续观察、仍需验证、已有方向的结构变化；只列行业研究问题而不回答；多家公司复用同一句投资判断或结论边界。",
    "不要用‘证据角色’‘结论边界’作为逐家公司机械标签；直接写该公司如何支持或反驳核心判断，以及这个判断仍可能错在哪里。",
    "AI 周报的‘本周核心行业判断’必须控制在 600—900 个汉字；不要把主题全文、公司介绍或来源索引复制到首页。",
    "AI 周报各章节职责互斥：样本质量只放边界和基线，行业阶段、价值链、需求侧和战略群组分别承担对应论证；删除跨章节重复段落。",
    "AI 周报的‘行业边界与样本质量’只保留样本口径、偏差和会改变判断的具体证据缺口，不写搜索、查阅、联系等投资经理任务。",
    "AI 周报的‘反向证据与证伪指标’只写可观察事实、数值或事件，以及它会增强、削弱还是证伪哪个判断；不得写人工任务清单。",
    "AI 周报不得新增名单外的一级标题；把‘数据偏差与待核验’并入‘行业边界与样本质量’，把‘投资含义与反向证据’并入语义对应的机会或反向证据章节。",
    "正文出现的每个数字引用 [n] 都必须在报告末尾的来源索引中有对应的 - [n] [标题](URL)；删除悬空引用以及依赖无效来源的外部事实。",
    "每个核心规律按‘融资共性 → 检索发现 → 为什么会发生 → 价值可能沉淀在哪里 → 对投资的启发 → 什么情况会推翻’展开。观点无需保证正确，但不能没有具体内容。",
    `必须保留一级标题：${requiredHeadings.join("、")}`,
    `本周融资事件白名单：${allowedCompanies.join("、") || "无"}`,
    quarantinedEntities.length ? "必须剥离的融资主体：" : "",
    ...quarantineInstructions,
    quarantinedEntities.length
      ? "从事件统计、正文论据、公司观察、附录和来源索引中移除上述主体及其关联融资事实；不要影响其他行业研究案例。"
      : "",
    "白名单外公司可以作为外部行业案例或反向证据保留，但不得写成本周融资事件；外部可核验事实必须保留对应 URL。",
    "事实审计只约束融资事实和外部事实来源，不约束投资观点是否正确。按问题逐项定点修复，不扩大删除范围。",
    `结构问题：${quality.reason || "无"}`,
    `事实问题：${JSON.stringify(factAudit?.issues || [])}`,
    `内容质检识别的废话：${JSON.stringify(factAudit?.contentIssues || [])}`,
    `剥离后的事件事实：${JSON.stringify(allowedEvents)}`,
    `已有研究来源：${JSON.stringify(normalizeSources(sources))}`,
    "如果原报告没有回答某个行业研究问题，就删除该问题，不要伪装成已经研究；如果已有检索材料能够回答，则直接写出发现和投资启发。",
    "不要生成跟踪任务或投资经理工作安排；AI 周报必须保留作为判断证伪条件的可观察指标。",
    "",
    "待改写正文：",
    String(report || "")
  ].filter(Boolean).join("\n");
}

function projectEventForRepair(event = {}) {
  return {
    companyName: event.companyName || event.displayName || "",
    region: event.region || "",
    financingDate: event.financingDate || "",
    financingRound: event.financingRound || "",
    financingAmount: event.financingAmount || "",
    financingValuation: event.financingValuation || "",
    investors: event.investors || [],
    business: event.business || event.summary || "",
    sourceUrls: event.sourceUrls || []
  };
}

function normalizeSources(values = []) {
  return (Array.isArray(values) ? values : []).flatMap((item) => {
    const url = typeof item === "string" ? item : item?.url;
    if (!/^https?:\/\/\S+$/i.test(String(url || "").trim())) return [];
    return [{
      url: String(url).trim().slice(0, 1000),
      title: String(typeof item === "string" ? "" : item?.title || "").replace(/\s+/g, " ").trim().slice(0, 240)
    }];
  }).slice(0, 200);
}

function mergeEntityIsolations(...groups) {
  const values = groups.flatMap((group) => Array.isArray(group) ? group : []);
  return values.filter((item, index) => (
    item?.identity && values.findIndex((candidate) => candidate?.identity === item.identity) === index
  ));
}

function stripMarkdownFence(value = "") {
  const text = String(value || "").trim();
  const match = text.match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i);
  return (match ? match[1] : text).trim();
}

module.exports = {
  buildAiWeeklyResearchRepairPrompt: buildWeeklyResearchRepairPrompt,
  buildWeeklyResearchRepairPrompt,
  createWeeklyFinancingReportRepairService
};
