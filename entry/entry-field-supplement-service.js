"use strict";

const {
  buildCompanyIdentityProfile
} = require("../shared-company/company-identity-profile.js");
const {
  evaluateCompanySourceIdentity,
  toRejectedSourceAttempt,
  toWithheldSourceAttempt
} = require("../shared-company/company-source-identity-service.js");

const { decideFieldUpdate, isUsefulValue, hasMarkdownTable, rankSupplementalPages } = require("../quality/public.js");
const { FINANCIAL_SECTION, hasValidFinancialData } = require("../company/entry-integration-public.js");
const { FINANCING_SECTIONS, hasValidFinancingData } = require("../company/entry-integration-public.js");
const { buildFinancingRoundSupplementQueries } = require("../shared-company/financing-round-supplement.js");
const { EntryCommandExecutor } = require("./commands/entry-command.js");
const { SupplementEntryFieldsCommand } = require("./commands/entry-action-commands.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");

function createEntryFieldSupplementService({
  crawlerService = null,
  modelAnalysisService = null,
  appendAuditEvent = async () => {},
  id,
  now
} = {}) {
  const commandExecutor = new EntryCommandExecutor({ appendAuditEvent });
  const audit = createAuditRecorder(appendAuditEvent);

  async function maybeSupplementLowQualityFields({ entry, draftData, material, sources, context, state }) {
    return commandExecutor.execute(new SupplementEntryFieldsCommand({
      entry,
      draftData,
      material,
      sources,
      context,
      state
    }, {
      supplementFields: maybeSupplementLowQualityFieldsOperation
    }));
  }

  async function maybeSupplementLowQualityFieldsOperation({ entry, draftData, context }) {
    if (entry.type !== "公司" || !crawlerService?.fetchCompanyInfoByQueries) return {};
    const plan = buildSupplementalSearchPlan(entry, draftData, {
      maxFields: 9,
      maxQueriesPerField: 3,
      remediationAttempt: context.remediationAttempt || 1,
      targetFields: context.targetFields || context.remediationPlan?.targetSections || []
    });
    if (!plan.length) return {};
    context.reportProgress?.({
      stage: "public-enrichment",
      stageIndex: 1,
      message: `字段质量不足，正在补充检索 ${plan.length} 个栏目。`,
      detail: plan.map((item) => `${item.section}：${item.queries.map((query) => query.query).join("；")}`).join("\n")
    });
    await audit.record("entry.field_supplement.plan", {
      actor: "字段补搜",
      entryId: entry.id,
      title: entry.title,
      fields: plan.map((item) => item.section),
      queries: plan.flatMap((item) => item.queries.map((query) => ({
        section: item.section,
        key: query.key,
        query: query.query
      }))),
      reasons: plan.map((item) => ({
        section: item.section,
        reasons: item.reasons || []
      })).filter((item) => item.reasons.length)
    });
    const publicInfo = await crawlerService.fetchCompanyInfoByQueries(entry.title, plan.flatMap((item) => item.queries), context);
    const rankedPages = rankSupplementalPages(
      (publicInfo.pages || []).filter((page) => String(page.rawText || page.rawMarkdown || page.searchSummary || "").trim()),
      { companyName: entry.title, plan }
    ).map((item) => ({ ...item.page, accuracyScore: item.score }));
    const relevance = await filterSupplementalPagesByEntity({
      entry,
      pages: rankedPages,
      modelAnalysisService,
      context
    });
    const usefulPages = relevance.pages;
    if (relevance.rejected.length) {
      await audit.record("entry.field_supplement.entity_filter", {
        actor: "字段补搜",
        entryId: entry.id,
        title: entry.title,
        rejected: relevance.rejected
      });
    }
    const aggregateSourceText = String(publicInfo.text || publicInfo.sourceText || "").trim();
    const retainedPageText = usefulPages
      .map((page) => page.rawText || page.rawMarkdown || page.searchSummary || "")
      .filter(Boolean)
      .join("\n\n")
      .trim();
    const sourceText = relevance.rejected.length ? retainedPageText : (aggregateSourceText || retainedPageText);
    if (!sourceText && !usefulPages.length) {
      await audit.record("entry.field_supplement.no_result", {
        actor: "字段补搜",
        entryId: entry.id,
        title: entry.title,
        fields: plan.map((item) => item.section)
      });
      return { plan };
    }
    const source = {
      id: id("src"),
      title: `${entry.title} 字段补搜`,
      type: "互联网检索资料",
      channel: "字段补搜",
      sourcePriority: "public-supplement",
      summary: `字段补搜：${plan.map((item) => item.section).join("、")}`,
      parsedText: sourceText,
      publicPages: usefulPages,
      rejectedSourceAttempts: relevance.rejected,
      usedBy: [],
      createdAt: now(),
      sourceFingerprint: `field-supplement:${entry.id}:${Date.now()}`
    };
    const supplementalText = [
      "以下是字段质量不足后触发的补充检索资料。只用于补齐对应栏目；如果没有明确证据，不要编造。",
      `目标栏目：${plan.map((item) => item.section).join("、")}`,
      source.parsedText
    ].filter(Boolean).join("\n\n");
    await audit.record("entry.field_supplement.sources_collected", {
      actor: "字段补搜",
      entryId: entry.id,
      title: entry.title,
      fields: plan.map((item) => item.section),
      queries: plan.flatMap((item) => item.queries.map((query) => query.query)),
      pages: usefulPages.length
    });
    return { plan, source, text: supplementalText };
  }

  return {
    maybeSupplementLowQualityFields
  };
}

function buildSupplementalSearchPlan(entry, draftData, options = {}) {
  const maxFields = options.maxFields || 9;
  const maxQueriesPerField = options.maxQueriesPerField || 3;
  const requestedFields = new Set((Array.isArray(options.targetFields) ? options.targetFields : [])
    .map((field) => String(field || "").replace(/^sections\./, "").trim())
    .filter(Boolean));
  const defaultFields = ["CEO", "融资历史", "本轮融资", "财务与经营数据", "商业模式", "客户与案例", "经营进展", "行业地位", "竞争对手"];
  const fields = (requestedFields.size ? Array.from(requestedFields) : defaultFields)
    .filter((field) => buildSupplementalQueries(entry.title, field).length);
  const currentSections = entry.sections || {};
  const incomingSections = draftData.selectedSections || {};
  const currentFormatted = entry.formattedSections || {};
  const incomingFormatted = draftData.formattedSections || {};
  const evidenceByField = buildEvidenceByField(draftData.fieldEvidence);
  const plan = [];
  for (const field of fields) {
    if (plan.length >= maxFields) break;
    const evidenceReasons = getSupplementEvidenceReasons(evidenceByField[field]);
    const allQueries = buildSupplementalQueries(entry.title, field, {
      current: currentSections[field],
      incoming: incomingSections[field],
      currentFormatted: currentFormatted[field],
      incomingFormatted: incomingFormatted[field],
      remediationAttempt: options.remediationAttempt || 1
    });
    const hasRoundBackfill = field === "融资历史" && allQueries.length > 0;
    const shouldSupplement = shouldSupplementField(field, currentSections[field], incomingSections[field], {
      currentFormatted,
      incomingFormatted
    }) || evidenceReasons.length > 0;
    if (!hasRoundBackfill && !shouldSupplement) continue;
    const queries = field === "融资历史" && allQueries.length > maxQueriesPerField
      ? allQueries
      : allQueries.slice(0, maxQueriesPerField);
    if (!queries.length) continue;
    plan.push({ section: field, queries, reasons: evidenceReasons });
  }
  return plan;
}

function buildEvidenceByField(fieldEvidence = []) {
  return (Array.isArray(fieldEvidence) ? fieldEvidence : []).reduce((map, item) => {
    const field = String(item?.field || item?.section || "").trim();
    if (field) map[field] = item;
    return map;
  }, {});
}

function getSupplementEvidenceReasons(evidence = {}) {
  const reasons = [];
  if (!evidence || typeof evidence !== "object") return reasons;
  const status = String(evidence.status || "").trim();
  if (status === "weak") reasons.push("weak_evidence");
  if (status === "conflict") reasons.push("conflict");
  const sources = Array.isArray(evidence.sources) ? evidence.sources : [];
  if (sources.length && sources.every((source) => source.sourceTrust === "current_snapshot")) {
    reasons.push("current_snapshot_only");
  }
  return Array.from(new Set(reasons));
}

function shouldSupplementField(field, current, incoming, options = {}) {
  const decision = decideFieldUpdate(field, current, incoming, options);
  if (decision.action === "reject") return true;
  if (!isUsefulValue(incoming)) return true;
  if (field === "CEO" && decision.reason !== "accepted") return true;
  if (FINANCING_SECTIONS.has(field) && !hasValidFinancingData(options.incomingFormatted?.[field], { section: field }) && !hasMarkdownTable(incoming)) return true;
  if (field === "财务与经营数据" && !hasValidFinancialData(options.incomingFormatted?.[FINANCIAL_SECTION]) && !hasMarkdownTable(incoming)) return true;
  return false;
}

function buildSupplementalQueries(companyName, field, context = {}) {
  const name = String(companyName || "").trim();
  const attempt = Math.max(1, Number(context.remediationAttempt || 1));
  const attemptSuffix = attempt >= 3
    ? "公司全称 官方 投资机构 被投企业"
    : (attempt >= 2 ? "官网 官方 新闻稿" : "");
  if (field === "融资历史") {
    const roundQueries = buildFinancingRoundQueries(name, `${context.current || ""}\n${context.incoming || ""}`);
    if (roundQueries.length) {
      return roundQueries.map((item) => ({
        ...item,
        query: `${item.query} ${attemptSuffix}`.trim()
      }));
    }
  }
  const map = {
    公司简介: ["公司简介 官网 关于我们", "公司 成立时间 总部 主营业务", "公司全称 官方介绍"],
    公司定位: ["公司定位 市场定位 战略定位", "公司使命 目标市场", "公司所处赛道 定位"],
    CEO: ["CEO 创始人 管理团队", "首席执行官 创始人", "董事长 CEO"],
    创始团队: ["创始团队 创始人 联合创始人", "管理团队 核心成员", "创始人 背景 官方"],
    核心业务: ["核心业务 主营业务 解决方案", "公司业务 官网", "主营产品 服务对象"],
    产品与服务: ["产品 服务 官网 产品页", "解决方案 产品矩阵", "主要产品 服务能力"],
    融资历史: ["融资历史 投资方 轮次 金额", "融资 投资方 估值", "股东 融资 领投 跟投"],
    本轮融资: ["最新融资 本轮融资 金额 投资方", "IPO 募资 本轮融资", "融资 资金用途 估值"],
    财务与经营数据: ["营收 收入 净利润 毛利", "财务数据 招股书 财报", "ARR 收入 利润 客户数"],
    商业模式: ["商业模式 收入模式 销售渠道", "销售模式 直销 经销 线上 线下", "定价 交付方式 收入来源"],
    客户与案例: ["客户 案例 合作 前五大客户", "代表客户 供应商 客户集中度", "落地案例 合作客户"],
    经营进展: ["经营进展 商业化 产品发布 客户拓展", "业务进展 市场拓展 产品进展", "最新进展 经营情况"],
    行业地位: ["行业地位 排名 市场份额", "行业排名 领先 企业", "市场地位 竞争优势"],
    竞争对手: ["竞争对手 竞品 竞争格局", "同行公司 主要玩家", "市场竞争 竞品"],
    风险与问题: ["风险 问题 挑战 监管", "经营风险 技术风险 市场风险", "争议 诉讼 合规 风险"],
    观点: ["投资观点 核心看点 风险", "公司分析 竞争优势 挑战", "行业评价 公司前景"]
  };
  return (map[field] || [])
    .map((suffix) => ({
      section: field,
      key: `${field}补搜`,
      query: `${name} ${suffix} ${attemptSuffix}`.trim()
    }));
}

async function filterSupplementalPagesByEntity({ entry = {}, pages = [], modelAnalysisService = null, context = {} } = {}) {
  if (!pages.length) return { pages: [], rejected: [], withheld: [] };
  if (!modelAnalysisService?.classifyCompanySourcePages) {
    return {
      pages: [],
      rejected: [],
      withheld: pages.map((page) => ({
        sourceUrl: page.url || "",
        reasonCode: "source_review_unavailable"
      }))
    };
  }
  const reviews = await modelAnalysisService.classifyCompanySourcePages(entry, pages, {
    ...context,
    actor: context.actor || "字段补搜来源审校"
  });
  if (!reviews.length) return {
    pages: [],
    rejected: [],
    withheld: pages.map((page) => ({
      sourceUrl: page.url || "",
      reasonCode: "source_review_unavailable"
    }))
  };
  const identity = buildCompanyIdentityProfile(entry);
  const rejected = [];
  const withheld = [];
  const kept = pages.filter((page, index) => {
    const review = reviews.find((item) => item.index === index);
    const decision = evaluateCompanySourceIdentity({
      identity,
      source: page,
      assessment: review,
      requireReadableBody: true,
      requireBodyEvidenceQuote: true
    });
    if (decision.decision === "accepted") return true;
    if (decision.decision === "rejected") rejected.push(toRejectedSourceAttempt(decision));
    else withheld.push(toWithheldSourceAttempt(decision));
    return false;
  });
  return { pages: kept, rejected, withheld };
}

function buildFinancingRoundQueries(companyName, text) {
  return buildFinancingRoundSupplementQueries(companyName, text, { maxQueries: 9 });
}

module.exports = {
  createEntryFieldSupplementService,
  filterSupplementalPagesByEntity,
  buildSupplementalSearchPlan,
  buildSupplementalQueries,
  shouldSupplementField
};
