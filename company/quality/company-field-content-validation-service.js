"use strict";

const {
  FINANCIAL_SECTION,
  buildFinancialSectionData,
  hasValidFinancialData
} = require("../formatting/company-financial-data-service.js");
const {
  FINANCING_SECTIONS,
  buildFinancingSectionData,
  hasValidFinancingData
} = require("../formatting/company-financing-data-service.js");
const {
  isBusinessModelOnlyFinancialSection
} = require("./company-publication-integrity.js");

const IDENTITY_FIELDS = new Set(["CEO", "创始团队"]);
const CONFLICT_SENSITIVE_FIELDS = new Set(["CEO", "创始团队", "本轮融资", "融资历史", "经营进展", "近期动态"]);
const DECISION_RESEARCH_FIELDS = new Set(["技术与产品壁垒", "竞争格局与差异化"]);

function createCompanyFieldContentValidationService() {
  function validate({ field = {}, result = {}, sourceText = "", attempt = 1 } = {}) {
    const fieldName = clean(field.name);
    const text = cleanBlock(result.text);
    if (!text) return accepted("empty_field");
    const semantic = normalizeSemanticValidation(result.semanticValidation || result.validation);
    const evidenceQuotes = normalizeQuotes(
      result.evidenceQuotes
      || result.evidenceQuote
      || semantic.evidenceQuotes
    );

    if (semantic.supported === false || semantic.fieldAligned === false) {
      return invalid(attempt, semantic.reason || "模型语义自检未通过");
    }
    if (CONFLICT_SENSITIVE_FIELDS.has(fieldName) && semantic.usesConflictedFacts === true) {
      return invalid(attempt, "字段使用了仍处于冲突状态的事实");
    }
    if (evidenceQuotes.length && !evidenceQuotes.every((quote) => quoteAppearsInSource(quote, sourceText))) {
      return invalid(attempt, "字段证据摘录无法在已接受来源正文中定位");
    }
    if (DECISION_RESEARCH_FIELDS.has(fieldName) && !evidenceQuotes.length) {
      return invalid(attempt, `${fieldName} 缺少可定位的正文证据摘录`);
    }
    if (DECISION_RESEARCH_FIELDS.has(fieldName)
      && (semantic.supported !== true || semantic.fieldAligned !== true)) {
      return invalid(attempt, `${fieldName} 缺少明确的证据支持与栏目对齐自检`);
    }
    if (IDENTITY_FIELDS.has(fieldName) && !evidenceQuotes.length) {
      return invalid(attempt, `${fieldName} 缺少原始身份正文摘录`);
    }
    if (fieldName === FINANCIAL_SECTION) {
      const data = buildFinancialSectionData(
        result.text || "",
        result.formatted || result.formattedSections?.[FINANCIAL_SECTION]
      );
      if (isBusinessModelOnlyFinancialSection(text, data)) {
        return invalid(attempt, "财务与经营数据仅描述商业模式，没有可验证的财务或经营指标");
      }
      if (!hasValidFinancialData(data) || !hasFinancialMetricSignal(text, data)) {
        return invalid(attempt, "财务与经营数据没有可验证的经营或财务指标");
      }
    }
    if (FINANCING_SECTIONS.has(fieldName)) {
      const data = buildFinancingSectionData(
        result.text || "",
        result.formatted || result.formattedSections?.[fieldName],
        { section: fieldName }
      );
      if (!hasValidFinancingData(data, { section: fieldName })) {
        return invalid(attempt, `${fieldName} 没有有效融资事件结构`);
      }
    }
    return accepted(semantic.reason || "field_contract_passed");
  }

  return { validate };
}

function normalizeSemanticValidation(value = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return {
    supported: optionalBoolean(value.supported),
    fieldAligned: optionalBoolean(value.fieldAligned ?? value.field_aligned),
    usesConflictedFacts: optionalBoolean(
      value.usesConflictedFacts
      ?? value.uses_conflicted_facts
    ),
    reason: clean(value.reason),
    evidenceQuotes: normalizeQuotes(value.evidenceQuotes || value.evidenceQuote)
  };
}

function hasFinancialMetricSignal(text, data) {
  const values = [
    text,
    ...(data?.tables || []).flatMap((table) => [
      table.title,
      table.tableType,
      ...(table.headers || []),
      ...(table.rows || []).flat()
    ])
  ].join(" ");
  return /(收入|营收|收益|利润|毛利|现金流|ARR|GMV|订单|合同额|客户数|成本|费用|亏损|EBITDA|revenue|profit|cash flow)/i.test(values);
}

function quoteAppearsInSource(quote, sourceText) {
  const comparableQuote = comparable(quote);
  return comparableQuote.length >= 8 && comparable(sourceText).includes(comparableQuote);
}

function invalid(attempt, reason) {
  return {
    action: Number(attempt) < 2 ? "retry" : "clear",
    accepted: false,
    reason: clean(reason)
  };
}

function accepted(reason) {
  return { action: "accept", accepted: true, reason: clean(reason) };
}

function normalizeQuotes(values) {
  return Array.from(new Set(
    (Array.isArray(values) ? values : [values]).map(clean).filter(Boolean)
  )).slice(0, 6);
}

function optionalBoolean(value) {
  if (value === true || value === false) return value;
  return undefined;
}

function comparable(value) {
  return String(value || "").replace(/\s+/g, "").toLowerCase();
}

function cleanBlock(value) {
  return String(value || "").replace(/\r\n?/g, "\n").trim();
}

function clean(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  CONFLICT_SENSITIVE_FIELDS,
  DECISION_RESEARCH_FIELDS,
  IDENTITY_FIELDS,
  createCompanyFieldContentValidationService,
  hasFinancialMetricSignal,
  quoteAppearsInSource
};
