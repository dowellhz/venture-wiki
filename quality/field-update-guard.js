const {
  FINANCING_SECTIONS,
  hasValidFinancialData,
  hasValidFinancingData,
  scoreFinancialData,
  scoreFinancingData
} = require("../company/public.js");
const { stripSourceCitations } = require("../text/public.js");
const {
  hasCrossSectionHeadingDump,
  hasFinancialSignal,
  hasMarkdownTable
} = require("../shared/field-content-shape.js");

const MISSING_VALUE_PATTERN = /当前来源未找到|需补充材料|人工核验|暂无|无证据|未披露|未找到相关可确认信息|未提供|不详|未知|N\/A|NA|null/i;

const TABLE_SECTIONS = new Set(["财务与经营数据", "融资历史", "本轮融资"]);
const SHORT_SECTIONS = new Set(["CEO"]);
const VALIDATED_CLEARABLE_SECTIONS = new Set(["财务与经营数据"]);
const INVALID_EXISTING_FINANCIAL_CLEAR_REASON = "invalid_existing_financial_clear";
const FINANCING_TERMS = /融资|投资方|领投|跟投|估值|轮次|股东|募资|IPO|投后|投前|认购/i;
const FINANCIAL_TERMS = /营收|收入|净利润|利润|毛利|毛利率|现金流|ARR|GMV|订单|客户数|同比|增长|成本|费用|亏损|EBITDA/i;
const CURRENT_FINANCING_TERMS = /本轮|最新融资|正在融资|计划融资|拟融资|募资用途|资金用途/i;
const HISTORY_FINANCING_TERMS = /历史融资|已完成|上一轮|过往融资|累计融资|天使轮|Pre-A轮|[A-G](?:\+{1,2})?轮/i;
const PAST_FINANCING_TERMS = /历史融资|已完成|上一轮|过往融资|累计融资/i;

function mergeProtectedSections(existingSections = {}, incomingSections = {}, options = {}) {
  const decisions = [];
  const merged = { ...(existingSections || {}) };
  for (const field of normalizeValidatedClearSections(options.clearSections)) {
    const current = String(merged[field] || "").trim();
    const incoming = String(incomingSections?.[field] || "").trim();
    if (!current || incoming) continue;
    delete merged[field];
    decisions.push(decision(field, "accept", "validated_clear", current, ""));
  }
  const currentFinancial = String(merged.财务与经营数据 || "").trim();
  const incomingFinancial = String(incomingSections?.财务与经营数据 || "").trim();
  if (
    isFinancingOnlyFinancialText(currentFinancial)
    && !hasPotentialFinancialReplacement(incomingFinancial, options.incomingFormatted?.财务与经营数据)
  ) {
    delete merged.财务与经营数据;
    decisions.push(decision(
      "财务与经营数据",
      "accept",
      INVALID_EXISTING_FINANCIAL_CLEAR_REASON,
      currentFinancial,
      ""
    ));
  }
  for (const [field, value] of Object.entries(incomingSections || {})) {
    const incoming = String(value || "").trim();
    if (!incoming) continue;
    const current = String(merged[field] || "").trim();
    const decision = decideFieldUpdate(field, current, incoming, options);
    decisions.push(decision);
    if (decision.action === "accept") merged[field] = incoming;
  }
  return { sections: merged, decisions };
}

function normalizeValidatedClearSections(values = []) {
  return Array.from(new Set(
    (Array.isArray(values) ? values : [values])
      .map((value) => String(value || "").trim())
      .filter((value) => VALIDATED_CLEARABLE_SECTIONS.has(value))
  ));
}

function preserveValidatedSectionClears(record = {}, original = {}) {
  const clearedSections = normalizeValidatedClearSections(original.clearedSections)
    .filter((field) => !String(original.sections?.[field] || "").trim());
  if (!clearedSections.length) return record;
  const sections = { ...(record.sections || {}) };
  const formattedSections = { ...(record.formattedSections || {}) };
  for (const field of clearedSections) {
    sections[field] = "";
    delete formattedSections[field];
  }
  return { ...record, sections, formattedSections, clearedSections };
}

function decideFieldUpdate(field, current, incoming, options = {}) {
  const hasCurrent = isUsefulValue(current);
  const hasIncoming = isUsefulValue(incoming);
  if (!hasIncoming) {
    return decision(field, "reject", "incoming_missing", current, incoming);
  }
  const invalidIncoming = decideInvalidIncoming(field, current, incoming, options);
  if (invalidIncoming) return invalidIncoming;
  if (!hasCurrent) return decision(field, "accept", "current_missing", current, incoming);

  if (isPollutedCurrentCleanIncomingUpgrade(field, current, incoming, options)) {
    return decision(field, "accept", "current_cross_section_pollution_cleanup", current, incoming);
  }

  if (isLanguageCleanupUpgrade(current, incoming)) {
    return decision(field, "accept", "language_cleanup_upgrade", current, incoming);
  }

  if (field === "公司简介" && isCompanyIntroTemplateDump(current) && isCompanyDefinitionIntro(incoming)) {
    return decision(field, "accept", "company_intro_template_cleanup", current, incoming);
  }

  if (field === "投资领域" && isOverBroadInvestmentField(current) && isFocusedInvestmentField(incoming)) {
    return decision(field, "accept", "investment_field_focus_upgrade", current, incoming);
  }

  if (!SHORT_SECTIONS.has(field) && isClearlyShorter(current, incoming, options)) {
    return decision(field, "reject", "content_shrink", current, incoming);
  }

  return decision(field, "accept", "accepted", current, incoming);
}

function decideInvalidIncoming(field, current, incoming, options = {}) {
  if (hasCrossSectionHeadingDump(field, incoming)) {
    return decision(field, "reject", "cross_section_heading_dump", current, incoming);
  }
  if (field === "投资领域" && isOverBroadInvestmentField(incoming)) {
    return decision(field, "reject", "investment_field_overbroad", current, incoming);
  }
  if (field === "CEO" && !isLikelyCeoFieldValue(incoming)) {
    return decision(field, "reject", "invalid_ceo_value", current, incoming);
  }
  if (TABLE_SECTIONS.has(field)) {
    return decideTableSectionUpdate(field, current, incoming, options);
  }
  return null;
}

function decideTableSectionUpdate(field, current, incoming, options = {}) {
  const context = buildTableUpdateContext(field, current, incoming, options);
  const structuredRegression = decideStructuredTableRegression(field, current, incoming, context);
  if (structuredRegression) return structuredRegression;
  if (!context.currentHasStructured && !context.currentHasFinancingStructured && context.currentHasTable
    && !context.incomingHasStructured && !context.incomingHasFinancingStructured && !context.incomingHasTable) {
    return decision(field, "reject", "table_regression", current, incoming);
  }
  if (field === "财务与经营数据" && !context.incomingHasStructured && !context.incomingHasTable && !hasFinancialSignal(incoming)) {
    return decision(field, "reject", "financial_signal_missing", current, incoming);
  }
  if (field === "财务与经营数据" && FINANCING_TERMS.test(incoming) && !FINANCIAL_TERMS.test(incoming)) {
    return decision(field, "reject", "financial_contains_financing_only", current, incoming);
  }
  if (field === "融资历史" && CURRENT_FINANCING_TERMS.test(incoming) && !HISTORY_FINANCING_TERMS.test(incoming)) {
    return decision(field, "reject", "financing_history_current_round_mix", current, incoming);
  }
  if (field === "本轮融资" && PAST_FINANCING_TERMS.test(incoming) && !CURRENT_FINANCING_TERMS.test(incoming)) {
    return decision(field, "reject", "current_round_history_mix", current, incoming);
  }
  return null;
}

function buildTableUpdateContext(field, current, incoming, options) {
  const isFinancial = field === "财务与经营数据";
  const isFinancing = FINANCING_SECTIONS.has(field);
  const currentStructured = isFinancial ? options.currentFormatted?.财务与经营数据 : null;
  const incomingStructured = isFinancial ? options.incomingFormatted?.财务与经营数据 : null;
  const currentFinancingStructured = isFinancing ? options.currentFormatted?.[field] : null;
  const incomingFinancingStructured = isFinancing ? options.incomingFormatted?.[field] : null;
  return {
    currentHasTable: hasMarkdownTable(current),
    incomingHasTable: hasMarkdownTable(incoming),
    currentStructured,
    incomingStructured,
    currentHasStructured: isFinancial && hasValidFinancialData(currentStructured),
    incomingHasStructured: isFinancial && hasValidFinancialData(incomingStructured),
    currentFinancingStructured,
    incomingFinancingStructured,
    currentHasFinancingStructured: isFinancing && hasValidFinancingData(currentFinancingStructured, { section: field }),
    incomingHasFinancingStructured: isFinancing && hasValidFinancingData(incomingFinancingStructured, { section: field })
  };
}

function decideStructuredTableRegression(field, current, incoming, context) {
  if (field === "财务与经营数据" && context.currentHasStructured && !context.incomingHasStructured && !context.incomingHasTable) {
    return decision(field, "reject", "structured_financial_regression", current, incoming);
  }
  if (field === "财务与经营数据" && context.currentHasStructured && context.incomingHasStructured
    && scoreFinancialData(context.incomingStructured).score < scoreFinancialData(context.currentStructured).score * 0.45) {
    return decision(field, "reject", "structured_financial_shrink", current, incoming);
  }
  if (FINANCING_SECTIONS.has(field) && context.currentHasFinancingStructured && !context.incomingHasFinancingStructured && !context.incomingHasTable) {
    return decision(field, "reject", "structured_financing_regression", current, incoming);
  }
  if (FINANCING_SECTIONS.has(field) && context.currentHasFinancingStructured && context.incomingHasFinancingStructured
    && scoreFinancingData(context.incomingFinancingStructured, { section: field }).score
      < scoreFinancingData(context.currentFinancingStructured, { section: field }).score * 0.45) {
    return decision(field, "reject", "structured_financing_shrink", current, incoming);
  }
  return null;
}

function decideTextUpdate(field, current, incoming, options = {}) {
  const currentText = String(current || "").trim();
  const incomingText = String(incoming || "").trim();
  if (!isUsefulValue(incomingText)) {
    return { value: currentText, decision: decision(field, "reject", "incoming_missing", currentText, incomingText) };
  }
  if (!isUsefulValue(currentText)) {
    return { value: incomingText, decision: decision(field, "accept", "current_missing", currentText, incomingText) };
  }
  if (isLanguageCleanupUpgrade(currentText, incomingText)) {
    return { value: incomingText, decision: decision(field, "accept", "language_cleanup_upgrade", currentText, incomingText) };
  }
  if (isClearlyShorter(currentText, incomingText, options)) {
    return { value: currentText, decision: decision(field, "reject", "content_shrink", currentText, incomingText) };
  }
  return { value: incomingText, decision: decision(field, "accept", "accepted", currentText, incomingText) };
}

function isUsefulValue(value) {
  const text = String(value || "").trim();
  if (!text) return false;
  return !MISSING_VALUE_PATTERN.test(text);
}

function isClearlyShorter(current, incoming, options = {}) {
  const currentLength = meaningfulLength(current);
  const incomingLength = meaningfulLength(incoming);
  const minCurrentLength = options.minCurrentLength || 80;
  const ratio = options.minLengthRatio || 0.45;
  return currentLength >= minCurrentLength && incomingLength < currentLength * ratio;
}

function meaningfulLength(value) {
  return stripSourceCitations(value, "")
    .replace(/\s+/g, "")
    .length;
}

function isLanguageCleanupUpgrade(current, incoming) {
  const currentProfile = languageProfile(current);
  const incomingProfile = languageProfile(incoming);
  if (currentProfile.asciiLetters < 40) return false;
  if (incomingProfile.chineseChars < 6) return false;
  if (currentProfile.englishRatio < 0.35) return false;
  if (currentProfile.chineseChars === 0 && incomingProfile.asciiLetters < currentProfile.asciiLetters) return true;
  return incomingProfile.englishRatio <= Math.max(0.34, currentProfile.englishRatio * 0.75)
    && incomingProfile.chineseRatio >= currentProfile.chineseRatio;
}

function languageProfile(value = "") {
  const text = stripSourceCitations(value, "");
  const asciiLetters = (text.match(/[A-Za-z]/g) || []).length;
  const chineseChars = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const total = asciiLetters + chineseChars;
  return {
    asciiLetters,
    chineseChars,
    englishRatio: total ? asciiLetters / total : 0,
    chineseRatio: total ? chineseChars / total : 0
  };
}

function isFinancingOnlyFinancialText(value = "") {
  const text = stripSourceCitations(value, "").replace(/\s+/g, " ").trim();
  return Boolean(text) && FINANCING_TERMS.test(text) && !FINANCIAL_TERMS.test(text);
}

function hasPotentialFinancialReplacement(value = "", formatted = null) {
  if (!isUsefulValue(value) || isFinancingOnlyFinancialText(value)) return false;
  return hasValidFinancialData(formatted) || hasMarkdownTable(value) || hasFinancialSignal(value);
}

function isPollutedCurrentCleanIncomingUpgrade(field, current, incoming, options = {}) {
  if (field === "公司简介" && isCompanyIntroTemplateDump(current)) return false;
  if (!hasCrossSectionHeadingDump(field, current)) return false;
  if (hasCrossSectionHeadingDump(field, incoming)) return false;
  if (field !== "财务与经营数据") return true;
  const incomingStructured = options.incomingFormatted?.财务与经营数据;
  const incomingHasStructured = hasValidFinancialData(incomingStructured);
  const incomingHasTable = hasMarkdownTable(incoming);
  if (!incomingHasStructured && !incomingHasTable && !hasFinancialSignal(incoming)) return false;
  if (FINANCING_TERMS.test(incoming) && !FINANCIAL_TERMS.test(incoming)) return false;
  return true;
}

function isLikelyPersonName(value) {
  const text = stripSourceCitations(value, "")
    .replace(/^(CEO|首席执行官|创始人|董事长)[:：]\s*/i, "")
    .trim();
  if (!text || MISSING_VALUE_PATTERN.test(text)) return false;
  if (/[，。；;、|｜\n]/.test(text)) return false;
  if (/(公司|成立|创立|创办|研发|业务|负责|博士|教授|团队|未知|未披露)/.test(text)) return false;
  if (/^[\u4e00-\u9fa5·]{2,8}$/.test(text)) return true;
  if (/^[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,3}$/.test(text)) return true;
  return false;
}

function isLikelyCeoFieldValue(value) {
  if (isLikelyPersonName(value)) return true;
  const text = stripSourceCitations(value, "").replace(/\s+/g, " ").trim();
  if (!text || MISSING_VALUE_PATTERN.test(text)) return false;
  if (text.length > 260) return false;
  if (!hasPersonNameSignal(text)) return false;
  return /(CEO|首席执行官|负责人|创始人兼\s*CEO|现任|担任|负责|履历|博士|教授|毕业|加入|曾任|工作经历|管理|统筹|带领)/i.test(text);
}

function hasPersonNameSignal(value = "") {
  const text = String(value || "").trim();
  return /^[\u4e00-\u9fa5·]{2,8}(?=[，,。；;\s]|$)/.test(text)
    || /^[A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,3}(?=[，,。；;\s]|$)/.test(text)
    || /(?:CEO|首席执行官|创始人兼\s*CEO|负责人|董事长)\s*(?:为|是|:|：)\s*[\u4e00-\u9fa5·]{2,8}/i.test(text);
}

function isCompanyIntroTemplateDump(value = "") {
  const text = stripSourceCitations(value, "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  const headings = text.match(/\d{1,2}[.、]\s*(一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东)/g) || [];
  const labels = text.match(/(?:公司名称|成立时间|总部地址|所属行业|公司阶段|官网\s*\/\s*产品链接|CEO)[:：]/g) || [];
  return headings.length >= 2 || labels.length >= 4;
}

function isCompanyDefinitionIntro(value = "") {
  const text = stripSourceCitations(value, "").replace(/\s+/g, " ").trim();
  if (!text || text.length > 280) return false;
  if (isCompanyIntroTemplateDump(text)) return false;
  return /(?:是|为)一家[^。！？!?；;]{0,140}(?:公司|企业|服务商|供应商|平台|厂商|机构)|(?:专注|聚焦|面向|提供|从事|研发)[^。！？!?；;]{0,140}(?:产品|服务|解决方案|平台|技术|业务|研发|生产|销售)/.test(text);
}

function isOverBroadInvestmentField(value = "") {
  const text = stripSourceCitations(value, "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  const level1Matches = text.match(/一级类目[:：]/g) || [];
  if (level1Matches.length >= 3) return true;
  const categorySeparators = text.match(/[；;]\s*(?:一级类目[:：])?/g) || [];
  return level1Matches.length >= 2 && categorySeparators.length >= 2 && text.length > 70;
}

function isFocusedInvestmentField(value = "") {
  const text = stripSourceCitations(value, "").replace(/\s+/g, " ").trim();
  if (!isUsefulValue(text)) return false;
  if (isOverBroadInvestmentField(text)) return false;
  const level1Matches = text.match(/一级类目[:：]/g) || [];
  if (level1Matches.length > 2) return false;
  return /(?:一级类目[:：].+二级类目[:：]|AI|智能|大模型|文娱|内容|企业服务|医疗|机器人|先进制造|半导体)/.test(text);
}

function decision(field, action, reason, current, incoming) {
  return {
    field,
    action,
    reason,
    currentLength: meaningfulLength(current),
    incomingLength: meaningfulLength(incoming)
  };
}

function summarizeRejectedDecisions(decisions = []) {
  return decisions
    .filter((item) => item.action === "reject")
    .map((item) => `${item.field}:${item.reason}`);
}

module.exports = {
  INVALID_EXISTING_FINANCIAL_CLEAR_REASON,
  mergeProtectedSections,
  decideFieldUpdate,
  decideTextUpdate,
  isUsefulValue,
  isLikelyPersonName,
  isLikelyCeoFieldValue,
  isOverBroadInvestmentField,
  isFocusedInvestmentField,
  hasCrossSectionHeadingDump,
  hasFinancialSignal,
  isFinancingOnlyFinancialText,
  isPollutedCurrentCleanIncomingUpgrade,
  hasMarkdownTable,
  isLanguageCleanupUpgrade,
  normalizeValidatedClearSections,
  preserveValidatedSectionClears,
  summarizeRejectedDecisions
};
