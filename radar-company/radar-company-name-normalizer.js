"use strict";

const {
  cleanCompanyName,
  inferCompanyNameFromDescription,
  inferItjuziCompanyName,
  hasFinancingHeadlineNoise
} = require("./title-utils.js");
const {
  looksLikeCompanyDescriptionName
} = require("../company/public.js");

function normalizeRadarCompanyName(candidate = {}) {
  const rawCompanyName = cleanCell(candidate.rawCompanyName || candidate.companyName || candidate.company || candidate.name || "");
  const sourceTitle = cleanCell(candidate.sourceTitle || candidate.title || "");
  const sourceText = cleanCell([candidate.sourceText, candidate.summary].filter(Boolean).join(" "));
  const titleName = sourceTitle ? cleanCompanyName(inferItjuziCompanyName(sourceTitle, sourceText)) : "";
  const descriptionName = cleanCompanyName(inferCompanyNameFromDescription(sourceText));
  const cleanedName = cleanCompanyName(rawCompanyName);
  const picked = pickBestName({ rawCompanyName, cleanedName, titleName, descriptionName, sourceText });
  const quality = classifyNameQuality({ rawCompanyName, cleanedName, picked, titleName, descriptionName, sourceText });
  return {
    companyName: picked,
    rawCompanyName,
    quality: quality.quality,
    reason: quality.reason,
    needsAi: quality.quality === "needs_ai",
    titleName,
    descriptionName
  };
}

function applyRadarCompanyNameNormalization(candidate = {}) {
  const normalized = normalizeRadarCompanyName(candidate);
  const next = {
    ...candidate,
    companyName: normalized.companyName || cleanCompanyName(candidate.companyName || ""),
    rawCompanyName: normalized.rawCompanyName || candidate.rawCompanyName || candidate.companyName || "",
    companyNameQuality: {
      quality: normalized.quality,
      reason: normalized.reason,
      titleName: normalized.titleName,
      descriptionName: normalized.descriptionName
    }
  };
  if (normalized.companyName && normalized.companyName !== cleanCompanyName(normalized.rawCompanyName)) {
    next.radarCompanyNameNormalized = true;
  }
  return { ...normalized, candidate: next };
}

function pickBestName({ rawCompanyName, cleanedName, titleName, descriptionName, sourceText }) {
  const rawDescription = looksLikeCompanyDescriptionName(rawCompanyName) || looksLikeCompanyDescriptionName(cleanedName);
  const rawNoisy = isSuspiciousName(rawCompanyName);
  const cleanedNoisy = isSuspiciousName(cleanedName);
  if (descriptionName && shouldPreferDescriptionName(rawCompanyName, cleanedName, descriptionName, sourceText)) {
    return descriptionName;
  }
  if (rawDescription) return cleanedName || rawCompanyName;
  if (titleName && !isSuspiciousName(titleName) && (rawNoisy || cleanedNoisy || !cleanedName)) {
    return titleName;
  }
  if (cleanedName && !cleanedNoisy) return cleanedName;
  if (descriptionName && !isSuspiciousName(descriptionName)) return descriptionName;
  if (titleName && !isSuspiciousName(titleName)) return titleName;
  return cleanedName || rawCompanyName;
}

function classifyNameQuality({ rawCompanyName, cleanedName, picked, titleName, descriptionName, sourceText }) {
  if (!picked) return { quality: "invalid", reason: "company-name-empty" };
  if (looksLikeCompanyDescriptionName(picked)) return { quality: "needs_ai", reason: "company-name-looks-like-description" };
  if (isSuspiciousName(picked)) return { quality: "needs_ai", reason: "company-name-still-looks-like-financing-headline" };
  if (rawCompanyName && isSuspiciousName(rawCompanyName)) {
    return picked === rawCompanyName
      ? { quality: "needs_ai", reason: "raw-company-name-looks-like-financing-headline" }
      : { quality: "repaired", reason: descriptionName === picked ? "repeated-description-subject" : "title-derived-short-name" };
  }
  if (cleanedName && picked !== cleanedName) {
    return { quality: "repaired", reason: descriptionName === picked ? "description-subject-preferred" : "title-derived-short-name" };
  }
  if (rawCompanyName && cleanedName && rawCompanyName !== cleanedName) {
    return { quality: "repaired", reason: "deterministic-financing-suffix-trimmed" };
  }
  if (picked.length > 30 && (titleName || descriptionName || /融资|投资|估值|轮|金额|参投|领投/.test(sourceText))) {
    return { quality: "needs_ai", reason: "company-name-too-long-for-radar-candidate" };
  }
  return { quality: "clean", reason: "clean" };
}

function shouldPreferDescriptionName(rawCompanyName, cleanedName, descriptionName, sourceText) {
  if (!descriptionName || isSuspiciousName(descriptionName)) return false;
  const current = cleanedName || rawCompanyName;
  if (!current) return true;
  if (current === descriptionName) return false;
  if (isSuspiciousName(rawCompanyName) || isSuspiciousName(current)) return true;
  if (current.includes(descriptionName)) return true;
  if (descriptionName.includes(current)) {
    const extension = descriptionName.slice(descriptionName.indexOf(current) + current.length);
    if (looksLikePredicateConnectorExtension(extension)) return false;
    return true;
  }
  return countTextOccurrences(sourceText, descriptionName) >= 2 && /(融资|投资|估值|轮|金额|参投|领投)/.test(current);
}

function looksLikePredicateConnectorExtension(value = "") {
  const extension = cleanCell(value);
  if (!extension) return false;
  return /^(?:[A-Za-z][A-Za-z0-9._-]{0,30})?[是为]$/.test(extension);
}

function isSuspiciousName(value) {
  const text = cleanCell(value);
  if (!text) return false;
  if (looksLikeCompanyDescriptionName(text)) return true;
  if (hasFinancingHeadlineNoise(text)) return true;
  if (text.length > 30 && /(融资|投资|估值|轮|金额|参投|领投)/.test(text)) return true;
  return false;
}

function countTextOccurrences(text, needle) {
  const value = cleanCell(text);
  const target = cleanCell(needle);
  if (!value || !target) return 0;
  return value.split(target).length - 1;
}

function cleanCell(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  applyRadarCompanyNameNormalization,
  normalizeRadarCompanyName
};
