"use strict";

const MAX_CANDIDATE_SEMANTIC_SOURCE_CHARS = 12000;

function buildCandidateSemanticNormalizationPrompt(candidate = {}) {
  return [
    "你是融资新闻结构化核验器。请只根据给定标题和正文判断融资主体、投资方、行业和主体归属。",
    "先判断材料是否明确描述目标主体的一次融资事件，并填写 financingSubjectConfirmed。",
    "companyName 只能是真实公司/产品/平台短名。",
    "不要把定义句、主营业务、应用场景、融资轮次、金额、估值、投资方、母公司或新闻标题尾巴放进公司名。",
    "如果当前解析公司名是“X 是/为/面向/专注/提供 ...”这类自然语言描述，必须从标题和正文证据中重取 X；不能输出整句。",
    "如果当前解析公司名包含“首轮融资/融资金额/200亿/估值/参投”等新闻标题内容，必须从正文反复出现的主体中重取，例如“快手可灵AI首轮融资200亿”应清洗为“可灵AI”。",
    "如果标题包含母公司+产品/平台，且正文多次说明融资主体是产品/平台，请输出产品/平台名。",
    "如果材料不足以确认主体，输出空 companyName、financingSubjectConfirmed=false、confidence 低于 0.5，并在 reason 说明缺少证据。",
    "投资方只输出原文明确称为领投、参投、跟投或投资方的机构/个人；不能根据句式猜测，不能把产品、技术、应用场景或新闻标题片段当投资方。",
    "investors 必须是对象数组，每项包含 name 和 evidenceQuote；evidenceQuote 必须逐字摘自给定材料且明确支持该投资方。不能提供原文证据时不要输出该投资方。",
    "industry 输出简洁的行业或赛道名称，并在 industryEvidenceQuote 提供逐字原文依据；材料不足时留空。",
    "targetLibrary 只能是 domestic、overseas 或 unknown。只有原文明确说明主体注册地、总部所在地或所属国家/地区时才能判断；中国公司填 domestic，其他国家或地区的公司填 overseas，证据不足填 unknown。",
    "companyCountryOrRegion 和 companyCountryEvidenceQuote 必须来自原文；不能根据公司名语言、新闻语言、币种、投资方或单一域名猜测主体归属。",
    "companyCountryOrRegion 是证据中的所在地原文，必须逐字截取自 companyCountryEvidenceQuote，不翻译、不补充原文没有的国家前缀；domestic/overseas 分类单独写入 targetLibrary。",
    candidate.entityEvidenceRecovery
      ? "这是融资主体补证。区分实际融资主体与同名公司、母公司、子公司及投资方。若来源间的主体或归属冲突无法用原文消解，targetLibrary 填 unknown，不得挑选单条引文强行裁决。"
      : "",
    "companyNameEvidenceQuote 必须逐字摘自给定材料，并包含 companyName。",
    "只能输出严格 JSON 对象，不要 Markdown，不要解释。",
    "JSON 字段：financingSubjectConfirmed, companyName, companyNameEvidenceQuote, investors, industry, industryEvidenceQuote, targetLibrary, companyCountryOrRegion, companyCountryEvidenceQuote, confidence, reason。confidence 为 0 到 1。",
    "",
    `当前解析公司名：${candidate.companyName || ""}`,
    `融资轮次：${candidate.round || ""}`,
    `融资金额：${candidate.amount || ""}`,
    `来源标题：${candidate.sourceTitle || ""}`,
    `新闻摘要：${candidate.summary || ""}`,
    candidate.routingEvidenceHint
      ? `生成草稿中的待复核所在地提示（仅用于定位原文，不可作为证据）：${candidate.routingEvidenceHint}`
      : "",
    `新闻正文：${String(candidate.sourceText || "").slice(0, MAX_CANDIDATE_SEMANTIC_SOURCE_CHARS)}`
  ].filter(Boolean).join("\n");
}

const buildCompanyNameNormalizationPrompt = buildCandidateSemanticNormalizationPrompt;

function buildCandidateExtractionPrompt(sourceText, config = {}) {
  return [
    `根据下面聚合搜索到的网页材料，整理最近${config.lookbackDays}天中国创业公司融资新闻。`,
    "只要创业公司或未上市科技企业融资事件，不要二级市场股票新闻。",
    "必须只依据材料中的网页内容和 URL，不要补充材料外的信息。",
    "每条候选先识别融资主体命名实体，再填写 companyName；companyName 必须是融资主体的真实公司/品牌/产品/平台短名。",
    "companyName 不得包含定义句、主营业务、应用场景、融资轮次、金额、估值、投资方或新闻标题后缀；如果材料写成“X 是/为/面向/专注/提供 ...”，companyName 只能输出 X。",
    "如果标题是“母公司+产品/平台+融资金额”，正文又反复指向产品/平台融资，companyName 输出产品/平台名。",
    "只有搜索标题、搜索摘要、URL 或“未获得可直接引用网页正文”的材料不得输出候选；每个候选必须来自同一个来源页里的可读正文，且正文至少同时支持公司主体、融资事件、轮次/金额/投资方/日期中的两项、主营业务或产品定位。",
    "如果材料只证明发生了融资，但缺少主营业务/产品定位，不要输出为自动入库候选；等待后续抓到公司官网、新闻正文或投资方公告后再输出。",
    "输出严格 JSON 数组，不要 Markdown，不要解释。",
    "每项字段：companyName, financingDate, round, amount, investors, industry, summary, sourceUrl。",
    "",
    sourceText
  ].join("\n");
}

module.exports = {
  MAX_CANDIDATE_SEMANTIC_SOURCE_CHARS,
  buildCandidateSemanticNormalizationPrompt,
  buildCandidateExtractionPrompt,
  buildCompanyNameNormalizationPrompt
};
