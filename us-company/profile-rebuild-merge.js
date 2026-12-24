"use strict";

const {
  US_COMPANY_CORE_DETAIL_SECTIONS,
  removeCopiedProductSection
} = require("./profile-core-sections.js");

const AI_NARRATIVE_SECTION_KEYS = [
  "公司简介",
  "公司定位",
  "核心业务",
  "产品与服务",
  "技术与能力",
  "商业模式",
  "市场与行业",
  "客户与案例",
  "行业地位",
  "竞争对手",
  "近期动态",
  "风险与问题",
  "观点",
  "经营进展"
];

const STALE_AI_VERIFICATION_SECTION_KEYS = [
  "US雷达核验问题",
  "资料核验问题"
];

function mergeUsCompanyAiResult(company = {}, result = {}) {
  const generatedSections = isPlainObject(result.sections) ? result.sections : {};
  const existingSections = Object.keys(generatedSections).length
    ? stripAiNarrativeSections(company.sections)
    : company.sections;
  const sections = removeCopiedProductSection(mergeObjectsPreferGenerated(generatedSections, existingSections));
  if (sections["行业地位"]) sections["市场与行业"] = sections["行业地位"];
  const generatedSummary = pickGeneratedSummary(result, generatedSections);
  const generatedDescription = pickGeneratedDescription(result, generatedSections);
  const hasGeneratedProfileContent = Boolean(generatedSummary || result.companyIntro || Object.keys(generatedSections).length);
  return {
    ...company,
    summary: generatedSummary || company.summary || "",
    oneLinerZh: result.oneLinerZh || generatedSummary || company.oneLinerZh || "",
    descriptionZh: generatedDescription || company.descriptionZh || "",
    verificationIssues: mergeVerificationIssues(
      company.verificationIssues,
      result.verificationIssues,
      result.resolvedVerificationIssues
    ),
    enrichmentError: result.enrichmentError || (hasGeneratedProfileContent ? "" : company.enrichmentError),
    companyIntro: result.companyIntro || "",
    companyIntroData: mergeObjectsPreferGenerated(
      result.companyIntroData,
      sanitizeExistingCompanyIntroDataForAi(company.companyIntroData)
    ),
    sections,
    formattedSections: mergeObjectsPreferGenerated(result.formattedSections, company.formattedSections),
    translationProvenance: mergeTranslationProvenance(
      company.translationProvenance,
      result.translationProvenance
    ),
    confidence: result.confidence || company.confidence,
    engine: result.engine || company.engine
  };
}

function mergeTranslationProvenance(existing = {}, generated = {}) {
  const citations = [];
  const seen = new Set();
  for (const citation of [
    ...(Array.isArray(existing?.citations) ? existing.citations : []),
    ...(Array.isArray(generated?.citations) ? generated.citations : [])
  ]) {
    const key = [
      citation?.fieldName || "",
      citation?.citation || "",
      citation?.sourceId || "",
      citation?.sourceUrl || citation?.originalSource?.url || ""
    ].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    citations.push(citation);
  }
  if (!citations.length && !existing?.sourceLanguage && !generated?.sourceLanguage) return undefined;
  return {
    ...(existing && typeof existing === "object" ? existing : {}),
    ...(generated && typeof generated === "object" ? generated : {}),
    sourceLanguage: generated?.sourceLanguage || existing?.sourceLanguage || "",
    citations
  };
}

function pickGeneratedSummary(result = {}, sections = {}) {
  return result.summary
    || result.oneLinerZh
    || sections["公司定位"]
    || sections["公司简介"]
    || "";
}

function pickGeneratedDescription(result = {}, sections = {}) {
  return result.descriptionZh
    || result.oneLinerZh
    || result.summary
    || sections["公司简介"]
    || sections["公司定位"]
    || "";
}

function mergeVerificationIssues(existing = [], incoming = [], resolved = []) {
  const resolvedSet = new Set((Array.isArray(resolved) ? resolved : [])
    .map((item) => String(item?.message || item || "").trim())
    .filter(Boolean));
  const seen = new Set();
  return [
    ...(Array.isArray(existing) ? existing : []),
    ...(Array.isArray(incoming) ? incoming : [])
  ].flatMap((item) => {
    const message = String(item?.message || item || "").trim();
    if (!message || resolvedSet.has(message) || seen.has(message)) return [];
    seen.add(message);
    return [message];
  }).slice(0, 20);
}

function overlayCanonicalCompanyIntroData(generated = {}, merged = {}) {
  const next = { ...(isPlainObject(merged) ? merged : {}) };
  if (isPlainObject(generated.basicInfo)) next.basicInfo = generated.basicInfo;
  if (isPlainObject(generated.financing)) next.financing = generated.financing;
  if (isPlainObject(generated.ownership)) next.ownership = generated.ownership;
  return next;
}

function overlayCanonicalFormattedSections(generated = {}, merged = {}) {
  const next = { ...(isPlainObject(merged) ? merged : {}) };
  for (const key of ["公司基本信息", "本轮融资", "融资历史"]) {
    if (isPlainObject(generated[key])) next[key] = generated[key];
  }
  return next;
}

function stripAiNarrativeSections(sections = {}) {
  const next = { ...(isPlainObject(sections) ? sections : {}) };
  for (const key of [...AI_NARRATIVE_SECTION_KEYS, ...STALE_AI_VERIFICATION_SECTION_KEYS]) {
    delete next[key];
  }
  return next;
}

function sanitizeExistingCompanyIntroDataForAi(value = {}) {
  if (!isPlainObject(value)) return {};
  const next = { ...value };
  for (const key of [
    "oneLine",
    "positioning",
    "products",
    "technology",
    "businessModel",
    "market",
    "customers",
    "progress"
  ]) {
    delete next[key];
  }
  return next;
}

function normalizeUsCompanyAiResult(result = {}) {
  return {
    ...result,
    type: "公司",
    sections: isPlainObject(result.sections) ? result.sections : {},
    formattedSections: isPlainObject(result.formattedSections) ? result.formattedSections : {},
    companyIntroData: isPlainObject(result.companyIntroData) ? result.companyIntroData : {}
  };
}

function profileStats(company = {}) {
  return {
    sections: Object.keys(company.sections || {}).length,
    companyIntroDataKeys: Object.keys(company.companyIntroData || {}).length,
    formattedSections: Object.keys(company.formattedSections || {}).length,
    fieldEvidence: Array.isArray(company.fieldEvidence) ? company.fieldEvidence.length : 0,
    timeline: Array.isArray(company.timeline) ? company.timeline.length : 0,
    hasCompanyIntro: Boolean(String(company.companyIntro || "").trim())
  };
}

function mergeObjectsPreferExisting(generated = {}, existing = {}) {
  const next = { ...(isPlainObject(generated) ? generated : {}) };
  for (const [key, value] of Object.entries(isPlainObject(existing) ? existing : {})) {
    next[key] = isPlainObject(value) && isPlainObject(next[key])
      ? mergeObjectsPreferExisting(next[key], value)
      : value;
  }
  return compactObject(next);
}

function mergeObjectsPreferGenerated(generated = {}, existing = {}) {
  const next = { ...(isPlainObject(existing) ? existing : {}) };
  for (const [key, value] of Object.entries(isPlainObject(generated) ? generated : {})) {
    next[key] = isPlainObject(value) && isPlainObject(next[key])
      ? mergeObjectsPreferGenerated(value, next[key])
      : value;
  }
  return compactObject(next);
}

function mergeRebuiltUsCompanySections(generated = {}, existing = {}) {
  const next = { ...(isPlainObject(existing) ? existing : {}) };
  for (const key of REBUILD_RESET_SECTION_KEYS) delete next[key];
  for (const [key, value] of Object.entries(isPlainObject(generated) ? generated : {})) {
    if (!hasMeaningfulValue(value)) continue;
    next[key] = value;
  }
  return removeCopiedProductSection(ensureUsCompanyCoreSectionKeys(next));
}

function mergeTargetedUsCompanyAnalysis(existing = {}, generated = {}, targetSections = []) {
  const targets = new Set((Array.isArray(targetSections) ? targetSections : [])
    .map(normalizeTargetSectionKey)
    .filter(Boolean));
  const sections = { ...(isPlainObject(existing.sections) ? existing.sections : {}) };
  for (const section of targets) {
    const value = generated.sections?.[section];
    if (hasMeaningfulValue(value)) sections[section] = value;
    else if (!Object.prototype.hasOwnProperty.call(sections, section)) sections[section] = "";
  }
  return {
    ...existing,
    sections,
    companyProfile: generated.companyProfile || existing.companyProfile,
    companyProfileQuality: generated.companyProfileQuality || existing.companyProfileQuality,
    companyProfileProjection: generated.companyProfileProjection || existing.companyProfileProjection,
    fieldEvidence: mergeTargetedFieldEvidence(existing.fieldEvidence, generated.fieldEvidence, targets),
    translationProvenance: mergeTargetedTranslationProvenance(
      existing.translationProvenance,
      generated.translationProvenance,
      targets
    ),
    updatedAt: generated.updatedAt || existing.updatedAt || existing.updated_at || ""
  };
}

function mergeTargetedFieldEvidence(existing = [], generated = [], targets = new Set()) {
  const previous = Array.isArray(existing) ? existing : [];
  const additions = (Array.isArray(generated) ? generated : []).filter((item) => (
    targets.has(normalizeTargetSectionKey(item?.fieldLabel || item?.field))
  ));
  if (!additions.length) return previous;
  const replaced = new Set(additions.map((item) => normalizeTargetSectionKey(item?.fieldLabel || item?.field)));
  return [
    ...previous.filter((item) => !replaced.has(normalizeTargetSectionKey(item?.fieldLabel || item?.field))),
    ...additions
  ];
}

function mergeTargetedTranslationProvenance(existing = {}, generated = {}, targets = new Set()) {
  const previousCitations = Array.isArray(existing?.citations) ? existing.citations : [];
  const generatedCitations = (Array.isArray(generated?.citations) ? generated.citations : []).filter((item) => (
    targets.has(normalizeTargetSectionKey(item?.fieldName))
  ));
  if (!generatedCitations.length) return existing;
  const replaced = new Set(generatedCitations.map((item) => normalizeTargetSectionKey(item?.fieldName)));
  return {
    ...(isPlainObject(existing) ? existing : {}),
    ...(isPlainObject(generated) ? generated : {}),
    citations: [
      ...previousCitations.filter((item) => !replaced.has(normalizeTargetSectionKey(item?.fieldName))),
      ...generatedCitations
    ]
  };
}

function normalizeTargetSectionKey(value) {
  return String(value || "").replace(/^sections\./, "").trim();
}

function ensureUsCompanyCoreSectionKeys(sections = {}) {
  const next = { ...(isPlainObject(sections) ? sections : {}) };
  for (const key of US_COMPANY_CORE_DETAIL_SECTIONS) {
    if (!Object.prototype.hasOwnProperty.call(next, key)) next[key] = "";
  }
  return next;
}

function hasMeaningfulValue(value) {
  if (typeof value === "string") return Boolean(value.trim());
  if (Array.isArray(value)) return value.length > 0;
  if (isPlainObject(value)) return Object.keys(value).length > 0;
  return value !== null && value !== undefined;
}

const REBUILD_RESET_SECTION_KEYS = new Set([
  "本轮融资",
  "融资历史",
  "US雷达核验问题",
  "资料核验问题"
]);

function compactObject(value = {}) {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => {
    if (item === null || item === undefined) return false;
    if (typeof item === "string") return item.trim();
    return true;
  }));
}

function chooseLongerArray(generated = [], existing = []) {
  const left = Array.isArray(generated) ? generated : [];
  const right = Array.isArray(existing) ? existing : [];
  return right.length >= left.length ? right : left;
}

function mergeTimeline(existing = [], generated = []) {
  const rows = [];
  const seen = new Set();
  for (const item of [...(Array.isArray(existing) ? existing : []), ...(Array.isArray(generated) ? generated : [])]) {
    if (isFinancingTimelineItem(item)) continue;
    const key = `${item?.date || ""}|${item?.text || ""}`;
    if (!item || seen.has(key)) continue;
    seen.add(key);
    rows.push(item);
  }
  return rows;
}

function isFinancingTimelineItem(item = {}) {
  const text = String(item?.text || "").trim();
  if (!text) return false;
  if (/融资事件|完成融资|raised|funding|financing|series\s+[a-j]|seed round/i.test(text)) return true;
  if (/[A-J]\+?轮|种子轮|天使轮|战略融资|股权融资|IPO/.test(text) && /[$￥¥]|美元|人民币|million|billion|资本|ventures?|capital|investors?|投资方/i.test(text)) return true;
  return false;
}

function stableJson(value) {
  return JSON.stringify(sortJson(value));
}

function sortJson(value) {
  if (Array.isArray(value)) return value.map(sortJson);
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortJson(value[key])]));
}

function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

module.exports = {
  chooseLongerArray,
  ensureUsCompanyCoreSectionKeys,
  isPlainObject,
  mergeObjectsPreferExisting,
  mergeObjectsPreferGenerated,
  mergeRebuiltUsCompanySections,
  mergeTargetedUsCompanyAnalysis,
  mergeTimeline,
  mergeTranslationProvenance,
  mergeVerificationIssues,
  mergeUsCompanyAiResult,
  normalizeUsCompanyAiResult,
  overlayCanonicalCompanyIntroData,
  overlayCanonicalFormattedSections,
  profileStats,
  sanitizeExistingCompanyIntroDataForAi,
  stableJson,
  stripAiNarrativeSections
};
