const { stripAnyCitations } = require("../text/public.js");

const DATE_TOKEN_PATTERN = /\d{4}年\d{1,2}月(?:\d{1,2}日)?/g;
const NUMBER_TOKEN_PATTERN = /(?:\d{4}年|\d+(?:\.\d+)?\s*(?:%|亿元|万元|万美元|亿美元|人民币|美元|人|家|轮|月|日)|[ABCDEF](?:\+{1,2})?轮|Pre-[A-Z](?:\+{1,2})?轮|IPO)/gi;
const FINANCING_TERMS = /融资|投资方|领投|跟投|估值|轮次|股东|募资|IPO|投后|投前|认购/i;
const FINANCIAL_TERMS = /营收|收入|净利润|利润|毛利|毛利率|现金流|ARR|GMV|订单|客户数|同比|增长|成本|费用|亏损|EBITDA/i;
const FORECAST_TERMS = /预计|预测|计划|目标|市场规模|TAM|空间|潜在|规划/i;
const HISTORY_ONLY_TERMS = /历史融资|已完成|上一轮|过往融资|累计融资/i;
const CURRENT_ONLY_TERMS = /本轮|最新融资|正在融资|计划融资|拟融资|募资用途|资金用途/i;
const PERSON_NAME_PATTERN = /[\u4e00-\u9fa5·]{2,8}|[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,3}/g;
const COMPANY_SECTION_NAMES = [
  "摘要", "公司简介", "投资领域", "CEO", "创始团队", "核心业务", "商业模式", "本轮融资", "融资历史",
  "财务与经营数据", "行业地位", "竞争对手", "近期动态", "风险与问题", "观点", "经营进展"
];

function auditDraftAccuracy({ draft = {}, sources = [], material = null, profile = "", qualityProfile = "" } = {}) {
  const findings = [];
  const sourceText = normalizeSourceTextList(sources) || String(material?.text || "").trim();
  if (!sourceText) return { findings, fieldAudits: [], scorePenalty: 0 };

  const effectiveProfile = String(profile || qualityProfile || "").trim();
  const fieldAudits = collectFieldAudits(draft);
  for (const audit of fieldAudits) {
    findings.push(...auditFieldEvidence(audit, sourceText, { profile: effectiveProfile }));
    findings.push(...auditFieldPlacement(audit));
  }

  const scorePenalty = findings.reduce((sum, finding) => {
    if (finding.severity === "error") return sum + 18;
    if (finding.severity === "warn") return sum + 6;
    return sum + 2;
  }, 0);
  return { findings, fieldAudits, scorePenalty };
}

function collectFieldAudits(draft = {}) {
  const audits = [];
  const basicInfo = draft.companyIntroData?.basicInfo && typeof draft.companyIntroData.basicInfo === "object"
    ? draft.companyIntroData.basicInfo
    : {};
  for (const [field, value] of Object.entries({
    公司名称: basicInfo.companyName || draft.title,
    CEO: basicInfo.ceo || draft.sections?.CEO,
    成立时间: basicInfo.foundedAt || basicInfo.foundedDate,
    总部地址: basicInfo.headquarters || basicInfo.location,
    所属行业: basicInfo.industry || draft.sections?.投资领域
  })) {
    if (isUseful(value)) audits.push({ field, value: String(value), kind: "basic" });
  }
  for (const [field, value] of Object.entries(draft.sections || {})) {
    if (!isUseful(value) || field === "公司简介") continue;
    audits.push({ field, value: String(value), kind: "section" });
  }
  return dedupeAudits(audits);
}

function auditFieldEvidence(audit, sourceText, options = {}) {
  const findings = [];
  const value = String(audit.value || "");
  const normalizedSource = normalizeForMatch(sourceText);
  if (!normalizedSource) return findings;

  if (audit.field === "CEO") {
    const person = extractPrimaryPersonName(value);
    if (person && !normalizedSource.includes(normalizeForMatch(person))) {
      findings.push(buildFinding("warn", "field_evidence_missing_person", `${audit.field} 缺少姓名证据`, `${audit.field} 中的「${person}」未在来源正文中命中。`, audit.field));
    }
    return findings;
  }

  const tokens = extractEvidenceTokens(value);
  if (!tokens.length) return findings;
  const missing = tokens.filter((token) => !sourceContainsEvidenceToken(normalizedSource, token)).slice(0, 4);
  const missingMaterialFact = missing.some((token) => /(?:%|亿元|万元|万美元|亿美元|人民币|美元|IPO|[ABCDEF](?:\+{1,2})?轮|Pre-[A-Z](?:\+{1,2})?轮)/i.test(token));
  if (missing.length && (missingMaterialFact || missing.length >= Math.min(2, tokens.length))) {
    findings.push(buildFinding(
      isRadarQualityProfile(options.profile) ? "info" : "warn",
      "field_evidence_missing_tokens",
      `${audit.field} 关键数值缺少证据`,
      `${audit.field} 中的关键值未在来源正文中命中：${missing.join("、")}。`,
      audit.field
    ));
  }
  return findings;
}

function sourceContainsEvidenceToken(normalizedSource, token) {
  const normalizedToken = normalizeForMatch(token);
  if (!normalizedToken) return true;
  if (normalizedSource.includes(normalizedToken)) return true;
  return dateTokenVariants(token).some((variant) => normalizedSource.includes(normalizeForMatch(variant)));
}

function dateTokenVariants(token = "") {
  const value = String(token || "").trim();
  const full = value.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日$/);
  if (full) {
    const [, year, month, day] = full;
    const paddedMonth = month.padStart(2, "0");
    const paddedDay = day.padStart(2, "0");
    return [
      `${year}-${paddedMonth}-${paddedDay}`,
      `${year}/${paddedMonth}/${paddedDay}`,
      `${year}.${paddedMonth}.${paddedDay}`,
      `${month}月${day}日`
    ];
  }
  const monthOnly = value.match(/^(\d{4})年(\d{1,2})月$/);
  if (monthOnly) {
    const [, year, month] = monthOnly;
    const paddedMonth = month.padStart(2, "0");
    return [`${year}-${paddedMonth}`, `${year}/${paddedMonth}`, `${year}.${paddedMonth}`];
  }
  return [];
}

function auditFieldPlacement(audit) {
  const value = String(audit.value || "");
  const findings = [];
  if (audit.field === "财务与经营数据") {
    if (hasCrossSectionHeadingDump(audit.field, value)) {
      findings.push(buildFinding("warn", "cross_section_heading_dump", "财务字段混入其它栏目", "财务与经营数据中出现其它 Wiki 栏目标题或相邻栏目内容，应拆回对应字段。", audit.field));
    }
    if (FINANCING_TERMS.test(value) && !FINANCIAL_TERMS.test(value)) {
      findings.push(buildFinding("warn", "financial_contains_financing_only", "财务字段疑似混入融资内容", "财务与经营数据应只放经营/财务指标，不应只包含融资轮次、投资方或估值。", audit.field));
    }
    if (FINANCING_TERMS.test(value) && FINANCIAL_TERMS.test(value)) {
      findings.push(buildFinding("info", "financial_scope_mixed", "财务字段包含非财务信息", "财务与经营数据中混入融资、估值或投资方，建议拆到融资字段。", audit.field));
    }
    if (FORECAST_TERMS.test(value) && FINANCIAL_TERMS.test(value)) {
      findings.push(buildFinding("info", "financial_contains_forecast", "财务字段包含预测口径", "财务与经营数据包含预测或市场规模口径，审核时需确认是否属于实际经营数据。", audit.field));
    }
  }
  if (audit.field === "融资历史" && CURRENT_ONLY_TERMS.test(value) && !HISTORY_ONLY_TERMS.test(value)) {
    findings.push(buildFinding("warn", "financing_history_current_round_mix", "融资历史疑似混入本轮融资", "融资历史应放已完成融资；本轮、拟融资、募资用途应放到本轮融资。", audit.field));
  }
  if (audit.field === "本轮融资" && HISTORY_ONLY_TERMS.test(value) && !CURRENT_ONLY_TERMS.test(value)) {
    findings.push(buildFinding("warn", "current_round_history_mix", "本轮融资疑似混入历史融资", "本轮融资应放最新一轮或当前融资计划；历史轮次应放到融资历史。", audit.field));
  }
  return findings;
}

function hasCrossSectionHeadingDump(field, value = "") {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  const names = COMPANY_SECTION_NAMES
    .filter((name) => name !== field)
    .map(escapeRegExp)
    .join("|");
  const headingPattern = new RegExp(`(?:^|\\s)(?:#{1,3}\\s*)?(?:${names})(?:\\s*#{1,3}|\\s*[：:]|\\s*$)`, "g");
  const matches = text.match(headingPattern) || [];
  if ((text.includes("##") || text.includes("###")) && matches.length >= 1) return true;
  return matches.length >= 2 && text.length > 80;
}

function rankSupplementalPages(pages = [], { companyName = "", plan = [] } = {}) {
  const fields = Array.from(new Set((plan || []).map((item) => item.section).filter(Boolean)));
  return (pages || [])
    .map((page) => ({ page, score: scoreSupplementalPage(page, { companyName, fields }) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || pageTextLength(b.page) - pageTextLength(a.page));
}

function scoreSupplementalPage(page = {}, { companyName = "", fields = [] } = {}) {
  const text = normalizeWhitespace([page.title, page.rawText, page.rawMarkdown, page.searchSummary].filter(Boolean).join("\n"));
  if (!text) return 0;
  let score = 0;
  const normalized = normalizeForMatch(text);
  const company = normalizeForMatch(companyName);
  if (company && normalized.includes(company)) score += 4;
  if (page.rawText || page.rawMarkdown) score += 2;
  if (text.length >= 160) score += 2;
  if (text.length >= 600) score += 1;
  if (fields.some((field) => fieldKeywords(field).some((keyword) => text.includes(keyword)))) score += 2;
  if (page.requireSourceVerification) score -= 3;
  if (!page.rawText && !page.rawMarkdown && page.searchSummary) score -= 1;
  return Math.max(0, score);
}

function fieldKeywords(field) {
  const map = {
    CEO: ["CEO", "首席执行官", "创始人", "董事长", "管理团队"],
    融资历史: ["融资", "投资方", "领投", "跟投", "估值", "轮"],
    本轮融资: ["本轮", "最新融资", "IPO", "募资", "资金用途"],
    财务与经营数据: ["营收", "收入", "净利润", "毛利", "ARR", "客户数"],
    商业模式: ["商业模式", "销售模式", "收入模式", "渠道"],
    客户与案例: ["客户", "案例", "合作", "前五大客户"],
    经营进展: ["经营", "进展", "产品", "商业化", "客户拓展"],
    行业地位: ["行业地位", "排名", "市场份额", "领先"],
    竞争对手: ["竞争对手", "竞品", "竞争格局", "同行"]
  };
  return map[field] || [field];
}

function normalizeSourceTextList(sources = []) {
  return normalizeWhitespace((sources || []).map((source) => [
    source?.parsedText,
    source?.extractedMarkdown,
    source?.summary,
    ...(source?.publicPages || []).flatMap((page) => [page.title, page.rawText, page.rawMarkdown, page.searchSummary])
  ].filter(Boolean).join("\n")).filter(Boolean).join("\n\n"));
}

function extractEvidenceTokens(value) {
  const text = String(value || "");
  const dateTokens = text.match(DATE_TOKEN_PATTERN) || [];
  const numberTokens = (text.match(NUMBER_TOKEN_PATTERN) || [])
    .filter((token) => !dateTokens.some((date) => date.includes(token)));
  return Array.from(new Set([...dateTokens, ...numberTokens]))
    .map((token) => token.trim())
    .filter((token) => token.length >= 2)
    .slice(0, 16);
}

function extractPrimaryPersonName(value) {
  const text = stripAnyCitations(value)
    .replace(/^(CEO|首席执行官|创始人|董事长|总经理)[:：]\s*/i, "")
    .trim();
  const matches = text.match(PERSON_NAME_PATTERN) || [];
  return matches.find((name) => !/CEO|Chief|公司|成立|创立|团队|博士|教授|University/i.test(name)) || "";
}

function dedupeAudits(audits) {
  const seen = new Set();
  return audits.filter((audit) => {
    const key = `${audit.field}:${String(audit.value).slice(0, 80)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function isUseful(value) {
  const text = String(value || "").trim();
  return Boolean(text) && !/当前来源未找到|需补充材料|人工核验|暂无|无证据|未披露|未知|不详/.test(text);
}

function pageTextLength(page = {}) {
  return String(page.rawText || page.rawMarkdown || page.searchSummary || "").length;
}

function normalizeForMatch(text) {
  return stripAnyCitations(text)
    .replace(/[^\u4e00-\u9fa5A-Za-z0-9.%-]+/g, "")
    .toLowerCase()
    .trim();
}

function normalizeWhitespace(text) {
  return String(text || "").replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function buildFinding(severity, category, title, message, field) {
  return { severity, category, title, message, field };
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isRadarQualityProfile(profile = "") {
  return ["financing_radar", "us_company_radar"].includes(String(profile || "").trim());
}

module.exports = {
  auditDraftAccuracy,
  collectFieldAudits,
  auditFieldEvidence,
  auditFieldPlacement,
  hasCrossSectionHeadingDump,
  rankSupplementalPages,
  scoreSupplementalPage,
  normalizeSourceTextList,
  extractEvidenceTokens,
  isRadarQualityProfile
};
