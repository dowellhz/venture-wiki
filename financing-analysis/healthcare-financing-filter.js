"use strict";

const STRUCTURED_HEALTHCARE_PATTERNS = [
  /医疗|医药|生命科学|健康|医院|诊所|临床|药物|药品|制药|创新药|疫苗|抗体|细胞治疗|基因治疗|基因检测|诊断|影像|手术|康复|护理|养老|医保|医疗器械|医械|口腔|眼科|肿瘤|免疫治疗|慢病|生物医药|合成生物/u,
  /\bhealth(?:care|tech)?\b|\bmedical\b|\bmedtech\b|\bbiotech\b|\bbiopharma\b|\bpharma(?:ceutical)?\b|\bclinical\b|\bclinic\b|\bhospital\b|\bdiagnostic(?:s)?\b|\btherapeutic(?:s)?\b|\bdrug\b|\bvaccine\b|\boncology\b|\bgenomic(?:s)?\b|\bpatient\b/i
];

const NARRATIVE_HEALTHCARE_PATTERNS = [
  /医疗|医药|医院|诊所|临床|药物|药品|制药|创新药|疫苗|抗体|细胞治疗|基因治疗|患者|疾病|治疗|手术|康复|护理|养老|医保|医疗器械|医械|口腔|眼科|肿瘤|免疫治疗|慢病/u,
  /\bhealthcare\b|\bmedical\b|\bmedtech\b|\bbiotech\b|\bbiopharma\b|\bpharma(?:ceutical)?\b|\bclinical\b|\bclinic\b|\bhospital\b|\btherapeutic(?:s)?\b|\bdrug\b|\bvaccine\b|\boncology\b|\bgenomic(?:s)?\b|\bpatient\b|\bsurgery\b/i
];

function isHealthcareFinancingEvent(event = {}) {
  if (!event || typeof event !== "object") return false;
  const unified = event.topicClassifications?.healthcare || (event.topicClassification?.topic === "healthcare" ? event.topicClassification : null);
  if (unified) return unified.included === true;
  const authoritative = resolveAuthoritativeHealthcareCategory(event);
  if (authoritative.resolved) return Boolean(authoritative.label);
  const structuredText = [
    event.industry,
    event.sector,
    event.category,
    ...(Array.isArray(event.tags) ? event.tags : [])
  ].join(" ");
  if (matchesHealthcare(structuredText, STRUCTURED_HEALTHCARE_PATTERNS)) return true;
  const narrativeText = [
    event.summary,
    event.business,
    event.whyItMatters,
    ...(Array.isArray(event.sourceTitles) ? event.sourceTitles : [])
  ].join(" ");
  return matchesHealthcare(narrativeText, NARRATIVE_HEALTHCARE_PATTERNS);
}

function resolveHealthcareCategoryLabel(event = {}) {
  if (!event || typeof event !== "object") return "";
  const unified = event.topicClassifications?.healthcare || (event.topicClassification?.topic === "healthcare" ? event.topicClassification : null);
  if (unified) return unified.included === true ? String(unified.subSector || "医疗健康 / 其他").trim() : "";
  const authoritative = resolveAuthoritativeHealthcareCategory(event);
  if (authoritative.resolved) return authoritative.label;
  const structured = [event.industry, event.sector, event.category, ...(Array.isArray(event.tags) ? event.tags : [])].join(" ");
  if (matchesHealthcare(structured, STRUCTURED_HEALTHCARE_PATTERNS)) return normalizeHealthcareCategoryLabel(structured);
  return isHealthcareFinancingEvent(event) ? "医疗健康 / 其他" : "";
}

function shouldFilterHealthcare(options = {}) {
  const raw = String(options.industryFocus || options.topic || options.variant || options.reportVariant || "").trim().toLowerCase();
  return ["healthcare", "health", "medical", "medtech", "bio", "biotech", "医疗", "医疗健康"].includes(raw);
}

function filterHealthcareFinancingEvents(events = []) {
  return (Array.isArray(events) ? events : []).filter(isHealthcareFinancingEvent);
}

function resolveAuthoritativeHealthcareCategory(event = {}) {
  const topicEvidence = event.topicEvidence && typeof event.topicEvidence === "object" ? event.topicEvidence : {};
  const classification = topicEvidence.directoryClassification && typeof topicEvidence.directoryClassification === "object"
    ? topicEvidence.directoryClassification
    : {};
  const categories = Array.isArray(classification.categories) ? classification.categories.filter(Boolean) : [];
  if (categories.length) {
    const healthcare = categories.find((category) => isHealthcareCategory(category));
    return { resolved: true, label: healthcare ? formatHealthcareCategory(healthcare) : "" };
  }
  const investmentField = String(topicEvidence.investmentField || "").trim();
  if (investmentField) {
    return {
      resolved: true,
      label: hasHealthcareTaxonomyRoot(investmentField)
        ? normalizeHealthcareCategoryLabel(investmentField)
        : ""
    };
  }
  return { resolved: false, label: "" };
}

function isHealthcareCategory(category = {}) {
  return hasHealthcareTaxonomyRoot(category.level1 || category.name || category.label);
}

function formatHealthcareCategory(category = {}) {
  const level2 = String(category.level2 || category.name || category.label || "").trim();
  return level2 ? `医疗健康 / ${level2.replace(/^医疗健康\s*\/\s*/u, "")}` : "医疗健康 / 其他";
}

function normalizeHealthcareCategoryLabel(value = "") {
  const text = String(value || "").trim();
  const canonical = text.match(/医疗健康\s*\/\s*([^,，;；|]+)/u);
  if (canonical) {
    const category = canonical[1].trim().replace(/\s{2,}.*$/u, "").replace(/\s+(?:CN|US)(?:\s.*)?$/iu, "");
    return `医疗健康 / ${category}`;
  }
  if (/AI|人工智能|machine learning/i.test(text)) return "医疗健康 / AI 医疗";
  if (/医疗器械|医械|medtech|medical device/i.test(text)) return "医疗健康 / 医疗器械";
  if (/创新药|制药|药物|biopharma|pharma|therapeutic|drug/i.test(text)) return "医疗健康 / 创新药";
  if (/医院|诊所|医疗服务|护理|康复|养老|hospital|clinic|patient care/i.test(text)) return "医疗健康 / 医疗服务";
  if (/生命科学|生物|biotech|genomic/i.test(text)) return "医疗健康 / 生命科学";
  return "医疗健康 / 其他";
}

function matchesHealthcare(value = "", patterns = []) {
  const text = String(value || "").trim();
  return Boolean(text) && patterns.some((pattern) => pattern.test(text));
}

function hasHealthcareTaxonomyRoot(value = "") {
  return /^(?:医疗健康|health(?:care)?)(?:\s*\/|$)/i.test(String(value || "").trim());
}

module.exports = {
  filterHealthcareFinancingEvents,
  isHealthcareFinancingEvent,
  resolveHealthcareCategoryLabel,
  shouldFilterHealthcare
};
