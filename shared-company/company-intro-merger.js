const { COMPANY_INTRO_MODULES } = require("./company-intro-schema-definition.js");
const { cleanBasicInfoFieldValue } = require("./company-intro-basic-info.js");
const {
  dedupeFinancingRounds
} = require("./company-intro-financing.js");
const { normalizeCompanyIntroData } = require("./company-intro-normalizer.js");
const { cleanValue } = require("./company-intro-text-utils.js");

function mergeCompanyIntroData(...items) {
  const merged = {};
  for (const item of items) {
    const normalized = normalizeCompanyIntroData(item || {});
    for (const module of COMPANY_INTRO_MODULES) {
      const current = merged[module.key] || {};
      const next = normalized[module.key] || {};
      if (module.key === "financing") {
        const rounds = dedupeFinancingRounds([
          ...(Array.isArray(current.rounds) ? current.rounds : []),
          ...(Array.isArray(next.rounds) ? next.rounds : [])
        ].filter(Boolean));
        const content = cleanValue(next.content || current.content || "");
        merged[module.key] = {
          ...current,
          ...next,
          rounds,
          ...(rounds.length && isMissingFinancingContent(content) ? { content: "" } : {})
        };
      } else if (module.key === "basicInfo") {
        merged[module.key] = mergeBasicInfoFields(current, next);
      } else {
        merged[module.key] = { ...current, ...next };
      }
    }
  }
  return normalizeCompanyIntroData(merged);
}

function isMissingFinancingContent(value) {
  const text = cleanValue(value);
  if (!text) return false;
  return /(?:当前来源未找到|需补充材料|需人工核验|未披露|暂无|不详)/.test(text);
}

function mergeBasicInfoFields(current = {}, next = {}) {
  const merged = { ...current };
  for (const [field, value] of Object.entries(next || {})) {
    const incoming = cleanBasicInfoFieldValue(field, value);
    if (!incoming) continue;
    const existing = cleanValue(merged[field] || "");
    if (!existing || isBetterBasicInfoValue(field, existing, incoming)) merged[field] = incoming;
  }
  return merged;
}

function isBetterBasicInfoValue(field, existing, incoming) {
  const cleanExisting = cleanBasicInfoFieldValue(field, existing);
  const cleanIncoming = cleanBasicInfoFieldValue(field, incoming);
  if (cleanExisting && !cleanIncoming) return false;
  if (!cleanExisting && cleanIncoming) return true;
  if (field === "公司名称") {
    if (incoming.length > existing.length && incoming.includes(existing)) return true;
    if (existing.length > incoming.length && existing.includes(incoming)) return false;
  }
  return true;
}

module.exports = {
  mergeCompanyIntroData
};
