"use strict";

const {
  companyNamesBrandOrLegalEquivalent,
  documentMatchesEntryCompany
} = require("../model/company-name-match-utils.js");
const {
  financingDateScore,
  financingRoundRank,
  getFinancingSectionData,
  normalizeFinancingDataStructure
} = require("../formatting/company-financing-data-service.js");
const {
  hasCrossSectionHeadingDump,
  hasFinancialSignal,
  hasMarkdownTable
} = require("../../shared/field-content-shape.js");
const { hasValidFinancialData } = require("../formatting/company-financial-data-service.js");
const { personNamesEquivalent } = require("../../shared/person-name-equivalence.js");
const { extractCeoName } = require("./rules/company-people-quality-rules.js");
const {
  definitionSubjectMatchesCompany,
  isCompanyDefinitionText
} = require("./rules/company-definition-quality-rules.js");
const { buildFinding, clean } = require("./rules/company-quality-utils.js");

const FINANCING_TERMS = /融资|投资方|领投|跟投|估值|轮次|股东|募资|IPO|投后|投前|认购/i;
const BUSINESS_MODEL_FINANCIAL_RE = /(?:通过|依靠|采用|以)[^。！？!?；;\n]{0,100}(?:销售|订阅|授权|服务|项目|收费|提供)[^。！？!?；;\n]{0,80}(?:收入|营收)|(?:获取|产生)收入|收入(?:主要)?来源于|收入模式|收费模式|销售模式/;
const QUANTIFIED_FINANCIAL_RE = /(?:\d[\d,.]*\s*(?:万|亿|美元|人民币|元|%|家|个|笔))|(?:同比|环比|毛利率|净利率|亏损|盈利|现金流|ARR|GMV|客户数|订单量|索赔量)/i;

function inspectCompanyPublicationIntegrity(entry = {}, { sources = [], profile = "" } = {}) {
  if (entry?.type && entry.type !== "公司") return [];
  const findings = [];
  inspectCompanyIdentity(entry, findings);
  inspectLeadershipConsistency(entry, findings);
  if (profile === "financing_radar") {
    inspectFundingParticipantReview(entry, findings);
    inspectRadarSummary(entry, findings);
    inspectRadarSourceRelevance(entry, sources, findings);
    inspectFinancialSection(entry, findings);
    inspectFinancingChronology(entry, findings);
    inspectCurrentFinancingConsistency(entry, findings);
  }
  return findings;
}

function inspectFundingParticipantReview(entry, findings) {
  const review = entry.fundingParticipantReview;
  if (!review || review.status !== "unresolved") return;
  findings.push(buildFinding(
    "error",
    "funding_participant_review_unresolved",
    "融资参与方尚未完成语义核验",
    "融资轮次或投资方缺少可核验来源，系统已保留草稿并等待 AI 复核重试。"
  ));
}

function inspectCompanyIdentity(entry, findings) {
  const structuredName = clean(
    entry.companyIntroData?.basicInfo?.公司名称
      || entry.companyIntroData?.basicInfo?.companyName
  );
  const title = clean(entry.title);
  if (!structuredName || !title) return;
  const aliasValue = entry.companyAliases || entry.aliases || [];
  const aliases = Array.isArray(aliasValue)
    ? aliasValue
    : String(aliasValue).split(/[、,，;；\n]/).filter(Boolean);
  if ([title, ...aliases].some((name) => companyNamesBrandOrLegalEquivalent(structuredName, name))) return;
  findings.push(buildFinding(
    "error",
    "company_identity_mismatch",
    "公司主体字段不一致",
    `条目标题「${title}」与基本信息公司名称「${structuredName}」不一致，禁止自动发布，需重新核验来源主体。`
  ));
}

function inspectLeadershipConsistency(entry, findings) {
  const context = { companyName: entry.title, title: entry.title };
  const basicCeo = extractCeoName(entry.companyIntroData?.basicInfo?.CEO || entry.companyIntroData?.basicInfo?.ceo || "", context);
  const sectionCeo = extractCeoName(entry.sections?.CEO || "", context);
  if (!basicCeo || !sectionCeo || personNamesEquivalent(basicCeo, sectionCeo)) return;
  findings.push(buildFinding(
    "error",
    "company_leadership_mismatch",
    "CEO 字段相互矛盾",
    `公司基本信息 CEO「${basicCeo}」与 CEO 栏目「${sectionCeo}」不一致，禁止自动发布，需按来源解决冲突。`
  ));
}

function inspectRadarSummary(entry, findings) {
  const summary = clean(entry.summary);
  if (!summary) return;
  if (!isCompanyDefinitionText(summary)) {
    findings.push(buildFinding(
      "error",
      "radar_company_summary_not_definition",
      "顶部摘要不是公司定义式",
      "融资雷达自动发布前，summary 必须说明公司定位和核心业务，不能是融资标题、来源字段串或网页标题拼接。"
    ));
    return;
  }
  if (!definitionSubjectMatchesCompany(summary, entry)) {
    findings.push(buildFinding(
      "error",
      "company_definition_entity_mismatch",
      "公司定义式主体不一致",
      `顶部摘要描述的主体与条目「${clean(entry.title)}」不一致，禁止自动发布，需改用目标公司的业务定义。`
    ));
    return;
  }
}

function inspectRadarSourceRelevance(entry, sources, findings) {
  const pages = (sources || []).flatMap((source) => Array.isArray(source?.publicPages) ? source.publicPages : []);
  const target = { title: entry.title, companyAliases: entry.companyAliases || entry.aliases || [] };
  const inspected = pages
    .map((page) => ({ page, text: publicPageText(page) }))
    .filter((item) => item.text.length >= 80);
  const mismatches = inspected.filter((item) => {
    const decision = clean(item.page?.entityRelevance?.decision);
    if (decision === "accepted") return false;
    if (decision === "rejected" || decision === "unknown") return true;
    return !documentMatchesEntryCompany(item.text, target);
  });
  if (!mismatches.length) return;
  const examples = mismatches.slice(0, 3).map((item) => clean(item.page?.title || item.page?.url || "未命名页面")).join("、");
  findings.push(buildFinding(
    "error",
    "company_source_entity_mismatch",
    "来源集合混入其它主体",
    `有 ${mismatches.length}/${inspected.length} 个来源页面未命中目标公司或已核验别名：${examples}。需移除无关页面后重新生成。`
  ));
}

function inspectFinancialSection(entry, findings) {
  const value = clean(entry.sections?.财务与经营数据);
  if (!value) return;
  const structured = entry.formattedSections?.财务与经营数据;
  const hasStructure = hasValidFinancialData(structured) || hasMarkdownTable(value);
  if (hasCrossSectionHeadingDump("财务与经营数据", value)) {
    findings.push(sectionFinding("财务与经营数据混入其它栏目标题或成段内容。"));
    return;
  }
  if (FINANCING_TERMS.test(value) && !hasFinancialSignal(value)) {
    findings.push(sectionFinding("财务与经营数据只包含融资、轮次、投资方或估值信息。"));
    return;
  }
  if (isBusinessModelOnlyFinancialSection(value, structured)) {
    findings.push(sectionFinding("财务与经营数据仅描述收入模式、销售方式或客户类型，没有披露财务或经营指标。"));
    return;
  }
  if (!hasStructure && !hasFinancialSignal(value)) {
    findings.push(sectionFinding("财务与经营数据没有财务或经营指标，疑似放入商业模式、团队或产品内容。"));
  }
}

function isBusinessModelOnlyFinancialSection(value, structured) {
  const text = clean(value);
  if (!text || hasValidFinancialData(structured) || hasMarkdownTable(text)) return false;
  return BUSINESS_MODEL_FINANCIAL_RE.test(text) && !QUANTIFIED_FINANCIAL_RE.test(text);
}

function inspectCurrentFinancingConsistency(entry, findings) {
  const history = getFinancingSectionData(entry, "融资历史");
  const current = getFinancingSectionData(entry, "本轮融资");
  const historyRanks = (history?.rounds || []).map((round) => financingRoundRank(round.round)).filter((rank) => rank > 1);
  const currentRank = financingRoundRank(current?.rounds?.[0]?.round);
  if (!historyRanks.length || currentRank <= 1) return;
  const latestRank = Math.max(...historyRanks);
  if (currentRank >= latestRank) return;
  findings.push(buildFinding(
    "error",
    "financing_current_round_stale",
    "本轮融资落后于融资历史",
    "本轮融资的轮次低于融资历史中已记录的最高轮次，禁止自动发布，需重建统一融资事实后再投影。"
  ));
}

function inspectFinancingChronology(entry, findings) {
  const structured = normalizeFinancingDataStructure({
    kind: "financingData",
    section: "融资历史",
    rounds: entry.companyIntroData?.financing?.rounds || []
  }, { section: "融资历史" }) || getFinancingSectionData(entry, "融资历史");
  const dated = (structured?.rounds || [])
    .map((round) => ({ ...round, dateScore: financingDateScore(round.date), roundRank: financingRoundRank(round.round) }))
    .filter((round) => round.dateScore > 0 && round.roundRank > 1)
    .sort((left, right) => left.dateScore - right.dateScore);
  for (let index = 1; index < dated.length; index += 1) {
    const previous = dated[index - 1];
    const current = dated[index];
    if (current.dateScore <= previous.dateScore || current.roundRank >= previous.roundRank) continue;
    findings.push(buildFinding(
      "error",
      "financing_round_regression",
      "融资轮次与时间顺序冲突",
      `${previous.date || "较早时间"}的「${previous.round}」晚于 ${current.date || "较晚时间"}记录的「${current.round}」，需核验轮次或日期后再发布。`
    ));
    return;
  }
}

function sectionFinding(detail) {
  return buildFinding(
    "error",
    "company_section_semantic_mismatch",
    "公司栏目语义错位",
    `${detail}需重新结构化后再发布。`
  );
}

function publicPageText(page = {}) {
  return clean([
    page.title,
    page.rawText,
    page.text,
    page.parsedText,
    page.rawMarkdown,
    page.searchSummary,
    page.searchSnippet,
    page.summary
  ].filter(Boolean).join("\n"));
}

module.exports = {
  inspectCompanyPublicationIntegrity,
  inspectCurrentFinancingConsistency,
  inspectFinancingChronology,
  inspectRadarSourceRelevance,
  isBusinessModelOnlyFinancialSection
};
