"use strict";

const {
  hasExplicitTargetRejectionIssue,
  resolveTargetOperatingCompany
} = require("../target-operating-company-classification.js");
const { hasCurrentStructuredIdentityConfirmation } = require("../source-correction-gate-service.js");
function createCandidatePatchService({
  normalizeText,
  fieldEvidenceArbitrationService
} = {}) {
  const normalize = requireDependency(normalizeText, "normalizeText");
  requireServiceMethod(fieldEvidenceArbitrationService, "shouldReplaceWebsite");
  requireServiceMethod(fieldEvidenceArbitrationService, "shouldAcceptFundingPatch");

  function applyAiCandidatePatch(candidate = {}, patch = null, {
    allowFundingClear = true
  } = {}) {
    if (!patch || typeof patch !== "object" || patch.aiNormalizationError) return candidate;
    const next = { ...candidate };
    if (shouldAcceptAiCompanyName(candidate, patch.nameEn)) {
      next.nameEn = patch.nameEn;
      next.companyName = patch.nameEn;
    } else if (isCleanCompanyName(patch.nameEn)) {
      next.companyAliases = Array.from(new Set([...(candidate.companyAliases || []), patch.nameEn].filter(Boolean))).slice(0, 12);
    }
    if (Array.isArray(patch.companyAliases) && patch.companyAliases.length) {
      next.companyAliases = Array.from(new Set([...(candidate.companyAliases || []), ...patch.companyAliases].filter(Boolean))).slice(0, 12);
    }
    const replaceWebsite = fieldEvidenceArbitrationService.shouldReplaceWebsite(candidate, patch);
    if (hasValue(patch.website) && (!hasValue(next.website) || replaceWebsite)) {
      next.website = patch.website;
      if (replaceWebsite && !hasValue(patch.domain)) next.domain = hostname(patch.website);
    }
    if (hasValue(patch.domain) && (!hasValue(next.domain) || replaceWebsite)) next.domain = patch.domain;
    for (const field of ["oneLinerEn", "headquartersText", "ceo"]) {
      if (!hasValue(next[field]) && hasValue(patch[field])) next[field] = patch[field];
    }
    if (hasValue(patch.cumulativeFundingAmount)) next.cumulativeFundingAmount = patch.cumulativeFundingAmount;
    for (const field of ["isChineseCompany", "chinaCompanyConfidence", "chinaCompanyEvidenceUrls", "chinaCompanyReason"]) {
      if (Object.prototype.hasOwnProperty.call(patch, field)) next[field] = patch[field];
    }
    for (const field of ["oneLinerZh", "descriptionZh"]) {
      if (hasValue(patch[field]) && (!hasValue(next[field]) || shouldReplaceChineseSummary(next[field]))) next[field] = patch[field];
    }
    if (patch.positioningAssessment && typeof patch.positioningAssessment === "object") {
      next.positioningAssessment = patch.positioningAssessment;
    }
    if (fieldEvidenceArbitrationService.shouldAcceptFundingPatch(candidate, patch, { allowFundingClear })) {
      for (const field of ["fundingAmount", "fundingRound", "investors"]) {
        if (Object.prototype.hasOwnProperty.call(patch, field)) next[field] = patch[field];
      }
    }
    if (Object.prototype.hasOwnProperty.call(patch, "shareholders")) next.shareholders = [];
    if (!hasValue(next.founders) && Array.isArray(patch.founders) && patch.founders.length) next.founders = patch.founders;
    if (Array.isArray(patch.founderProfiles) && patch.founderProfiles.length) {
      next.founderProfiles = mergeFounderProfiles(next.founderProfiles, patch.founderProfiles);
    }
    const targetOperatingCompany = resolveTargetOperatingCompany(patch);
    if (!targetOperatingCompany) {
      next.failureCategory = "not_target_company";
      next.enrichmentError = "AI 整理判断为非目标公司或实体不匹配";
    }
    if (hasCurrentStructuredIdentityConfirmation(patch, 1)) {
      next.verificationIssues = (candidate.verificationIssues || [])
        .filter((issue) => !hasExplicitTargetRejectionIssue(issue));
    }
    if (Array.isArray(patch.verificationIssues)) {
      next.verificationIssues = Array.from(new Set(patch.verificationIssues.map((item) => String(item || "").trim()).filter(Boolean))).slice(0, 20);
    }
    if (Number(patch.confidence) > Number(next.confidence || 0)) {
      next.confidence = Math.min(0.9, Number(patch.confidence));
    }
    return next;
  }

  function shouldReplaceChineseSummary(value = "") {
    const text = normalize(value);
    if (!text) return true;
    if (/中文表述需由\s*AI\s*整理补全/.test(text)) return true;
    if (/公开资料显示其[^。]*[A-Za-z][^。]*。?/.test(text)) return true;
    return false;
  }

  function shouldAcceptAiCompanyName(candidate = {}, value = "") {
    if (!isCleanCompanyName(value)) return false;
    const current = normalize(candidate.nameEn || candidate.companyName || "");
    const proposed = normalize(value);
    if (!current) return true;
    const currentLower = current.toLowerCase();
    const proposedLower = proposed.toLowerCase();
    if (/\bai$/i.test(current) && currentLower.replace(/\s+ai$/i, "") === proposedLower) return false;
    if (compactCompanyNameKey(currentLower) === compactCompanyNameKey(proposedLower)) return false;
    return true;
  }

  function isCleanCompanyName(value) {
    const text = normalize(value);
    return text.length >= 2
      && text.length <= 100
      && !/\b(raised|raises|revealed|announced|funding|today|gets|lands|secures)\b/i.test(text);
  }

  return {
    applyAiCandidatePatch,
    cleanResolvedVerificationIssues,
    hasValue,
    isCleanCompanyName,
    shouldReplaceChineseSummary
  };
}

function compactCompanyNameKey(value = "") {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function mergeFounderProfiles(current = [], incoming = []) {
  const byName = new Map();
  const orderedKeys = [];
  for (const item of [...(Array.isArray(current) ? current : []), ...(Array.isArray(incoming) ? incoming : [])]) {
    const profile = cleanFounderProfile(item);
    if (!profile.name) continue;
    const key = profile.name.toLowerCase();
    if (!byName.has(key)) orderedKeys.push(key);
    if (!byName.has(key) || founderProfileScore(profile) > founderProfileScore(byName.get(key))) byName.set(key, profile);
  }
  return orderedKeys.map((key) => byName.get(key)).filter(Boolean).slice(0, 12);
}

function cleanFounderProfile(item = {}) {
  return {
    name: cleanProfileText(item?.name, 100),
    role: cleanProfileText(item?.role, 120),
    backgroundZh: cleanProfileText(item?.backgroundZh, 260),
    sourceUrl: cleanProfileText(item?.sourceUrl, 500)
  };
}

function founderProfileScore(profile = {}) {
  return (profile.backgroundZh ? 20 + Math.min(profile.backgroundZh.length, 180) : 0)
    + (profile.role ? 10 + Math.min(profile.role.length, 80) : 0)
    + (profile.sourceUrl ? 5 : 0);
}

function cleanProfileText(value = "", maxLength = 260) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function hostname(value = "") {
  try {
    return new URL(value).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

function cleanResolvedVerificationIssues(candidate = {}) {
  const issues = Array.isArray(candidate.verificationIssues) ? candidate.verificationIssues : [];
  if (!issues.length) return issues;
  const summary = candidate.enrichmentSummary || {};
  const sourceCount = Number(summary.sourceCount || (Array.isArray(candidate.sourceUrls) ? candidate.sourceUrls.length : 0));
  const independentSources = Number(summary.independentSources || summary.sourceCount || 0);
  return issues.filter((issue) => {
    const text = String(issue || "");
    if (sourceCount > 0 && /仅手动添加|无任何来源|无任何来源信息|无法验证/.test(text)) return false;
    if (sourceCount >= 2 && /来源不足|独立来源不足|至少\s*2\s*个独立来源/.test(text)) return false;
    if (independentSources >= 2 && /独立来源/.test(text)) return false;
    return Boolean(text.trim());
  });
}

function hasValue(value) {
  if (Array.isArray(value)) return value.length > 0;
  return String(value || "").trim().length > 0;
}

function requireDependency(value, name) {
  if (typeof value !== "function") throw new TypeError(`${name} dependency must be a function`);
  return value;
}

function requireServiceMethod(service, method) {
  if (typeof service?.[method] !== "function") throw new TypeError(`fieldEvidenceArbitrationService.${method} dependency must be a function`);
}

module.exports = {
  createCandidatePatchService,
  cleanResolvedVerificationIssues,
  hasValue
};
