"use strict";

const GENERIC_TERMS_BY_GROUP = Object.freeze({
  profile: ["官网", "公司介绍", "主营业务"],
  business: ["产品", "服务", "商业模式"],
  moat_competition: ["核心产品 技术验证", "客户案例 产品对比", "竞争对手 替代方案"],
  leadership: ["CEO", "创始人", "管理团队"],
  current_financing: ["最新融资", "金额", "投资方"],
  financing_history: ["融资历史", "轮次", "投资方"],
  financials: ["营收", "利润", "客户", "经营进展"],
  risk_opinion: ["风险", "挑战", "行业分析"],
  identity_discovery: ["official", "company", "about", "business"]
});

function createCompanyResearchQueryPolicyService() {
  function normalizeQuery(query = {}, identityContext = {}) {
    const mode = query.mode === "conflict_resolution"
      ? "conflict_resolution"
      : "evidence_gap";
    const group = clean(query.researchGroup || query.group || query.key || query.section || "profile");
    const intendedFields = unique(query.intendedFields || query.fields || query.field || []);
    const knownAnchors = new Map(
      (identityContext.anchors || []).map((anchor) => [normalizeTerm(anchor.value), anchor])
    );
    const suppliedTerms = normalizeTerms(query.queryTerms);
    const allowedTerms = suppliedTerms.filter((term) => isAllowedTerm(term, mode, knownAnchors));
    const canonicalName = clean(identityContext.canonicalName || query.companyName);
    const terms = allowedTerms.length && allowedTerms.length === suppliedTerms.length
      ? allowedTerms
      : fallbackTerms(canonicalName, group, intendedFields);
    return {
      ...query,
      mode,
      query: unique(terms.map((term) => term.value)).join(" "),
      queryTerms: terms,
      intendedFields,
      provenanceComplete: allowedTerms.length === suppliedTerms.length && suppliedTerms.length > 0
    };
  }

  function buildInitialQueries(companyName, intents = [], identityContext = {}) {
    const canonicalName = clean(identityContext.canonicalName || companyName);
    const verifiedBusiness = (identityContext.verifiedBusinessAnchors || []).slice(0, 2);
    const identityTerms = [
      term(canonicalName, "company", "canonical_name"),
      ...verifiedBusiness.map((anchor) => ({ ...anchor }))
    ].filter((item) => item.value);
    const prioritized = [];
    if (identityContext.ambiguousEnglishName) {
      prioritized.push(normalizeQuery({
        key: "身份发现",
        group: "identity_discovery",
        researchGroup: "identity_discovery",
        section: "身份发现",
        intendedFields: ["公司简介", "公司定位", "核心业务", "产品与服务"],
        priority: 120,
        queryTerms: identityTerms.length > 1
          ? [...identityTerms, term("official company", "generic", "identity_discovery")]
          : [term(canonicalName, "company", "canonical_name"), term("official company about business", "generic", "identity_discovery")]
      }, identityContext));
    }
    for (const [index, item] of (Array.isArray(intents) ? intents : []).entries()) {
      const group = inferGroup(item.key);
      const generic = genericTerms(group);
      prioritized.push(normalizeQuery({
        ...item,
        id: item.id || `initial:${index + 1}`,
        queryId: item.queryId || item.id || `initial:${index + 1}`,
        group,
        researchGroup: group,
        queryTerms: [
          term(canonicalName, "company", "canonical_name"),
          ...(identityContext.ambiguousEnglishName ? verifiedBusiness : []),
          ...generic.map((value) => term(value, "generic", group))
        ],
        priority: Number(item.priority) || (item.key === "综合" ? 20 : 80 - index)
      }, identityContext));
    }
    return dedupeQueries(prioritized).slice(0, 18);
  }

  return { buildInitialQueries, normalizeQuery };
}

function isAllowedTerm(termValue, mode, knownAnchors) {
  if (["company", "generic"].includes(termValue.status)) return true;
  const known = knownAnchors.get(normalizeTerm(termValue.value));
  if (!known || known.status !== termValue.status) return false;
  if (termValue.status === "verified") {
    return Boolean(
      clean(termValue.sourceUrl || known.sourceUrl)
      && clean(termValue.evidenceQuote || known.evidenceQuote)
    );
  }
  return mode === "conflict_resolution"
    && ["hypothesis", "conflicted"].includes(termValue.status);
}

function fallbackTerms(companyName, group, intendedFields) {
  return [
    term(companyName, "company", "canonical_name"),
    ...genericTerms(group, intendedFields).map((value) => term(value, "generic", group))
  ].filter((item) => item.value);
}

function genericTerms(group, intendedFields = []) {
  const direct = GENERIC_TERMS_BY_GROUP[group];
  if (direct) return direct.slice(0, 3);
  if (intendedFields.some((field) => /融资/.test(field))) return GENERIC_TERMS_BY_GROUP.financing_history;
  if (intendedFields.some((field) => /财务|经营/.test(field))) return GENERIC_TERMS_BY_GROUP.financials;
  if (intendedFields.some((field) => /CEO|创始/.test(field))) return GENERIC_TERMS_BY_GROUP.leadership;
  return GENERIC_TERMS_BY_GROUP.profile;
}

function inferGroup(key = "") {
  const value = clean(key);
  if (/CEO|创始|团队/.test(value)) return "leadership";
  if (/融资/.test(value)) return "financing_history";
  if (/产品|业务/.test(value)) return "business";
  if (/风险|观点/.test(value)) return "risk_opinion";
  return "profile";
}

function normalizeTerms(values) {
  return (Array.isArray(values) ? values : [])
    .map((item) => (
      item && typeof item === "object"
        ? {
            value: clean(item.value || item.term),
            status: normalizeStatus(item.status),
            kind: clean(item.kind || item.type),
            sourceUrl: clean(item.sourceUrl || item.url),
            evidenceQuote: clean(item.evidenceQuote || item.quote)
          }
        : term(item, "hypothesis", "")
    ))
    .filter((item) => item.value);
}

function term(value, status, kind) {
  return {
    value: clean(value),
    status,
    kind: clean(kind),
    sourceUrl: "",
    evidenceQuote: ""
  };
}

function normalizeStatus(value) {
  const status = clean(value).toLowerCase();
  return ["company", "generic", "verified", "hypothesis", "conflicted"].includes(status)
    ? status
    : "hypothesis";
}

function dedupeQueries(queries) {
  const seen = new Set();
  return queries.filter((item) => {
    const key = normalizeTerm(item.query);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function normalizeTerm(value) {
  return clean(value).toLowerCase();
}

function unique(values) {
  return Array.from(new Set(
    (Array.isArray(values) ? values : [values]).map(clean).filter(Boolean)
  ));
}

function clean(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  GENERIC_TERMS_BY_GROUP,
  createCompanyResearchQueryPolicyService,
  inferGroup
};
