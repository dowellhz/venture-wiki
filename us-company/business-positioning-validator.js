"use strict";

const {
  normalizeUrlForCompare
} = require("./enrichment/source-relevance-service.js");

const POSITIONING_KINDS = new Set([
  "business_definition",
  "financing_only",
  "slogan",
  "insufficient_evidence"
]);

function normalizePositioningAssessment(value = {}) {
  const normalizedKind = String(value?.kind || "").trim().toLowerCase();
  const kind = POSITIONING_KINDS.has(normalizedKind)
    ? normalizedKind
    : "";
  return {
    kind,
    confidence: clampConfidence(value?.confidence),
    evidenceUrls: cleanUrls(value?.evidenceUrls),
    reason: cleanText(value?.reason, 240)
  };
}

function evaluateBusinessPositioning(candidate = {}, config = {}) {
  const texts = positioningTexts(candidate);
  if (!texts.length) return failed("missing", "公司定位");

  const assessment = readPositioningAssessment(candidate);
  if (!assessment.kind) return evaluateLegacyPositioning(texts);
  if (assessment.kind !== "business_definition") {
    return failedFromAssessment(assessment, positioningFailureMessage(assessment.kind));
  }

  const configuredMinConfidence = Number(config.businessPositioningMinConfidence);
  const minConfidence = Number.isFinite(configuredMinConfidence) ? configuredMinConfidence : 0.7;
  if (assessment.confidence < minConfidence) {
    return failedFromAssessment(assessment, `公司定位置信度 ${assessment.confidence} < ${minConfidence}`, "low_confidence");
  }
  const evidenceUrls = new Set(assessment.evidenceUrls.map(normalizeUrlForCompare).filter(Boolean));
  const supportedEvidence = (Array.isArray(candidate.sourceEvidence) ? candidate.sourceEvidence : [])
    .filter((item) => item?.field === "businessPositioning" && !item.blocked)
    .some((item) => evidenceUrls.has(normalizeUrlForCompare(item.sourceUrl)));
  if (!evidenceUrls.size || !supportedEvidence) {
    return failedFromAssessment(assessment, "公司定位缺少相关来源支持", "unsupported");
  }

  return {
    passed: true,
    reason: "",
    code: "business_definition",
    confidence: assessment.confidence,
    evidenceUrls: assessment.evidenceUrls,
    legacy: false
  };
}

function evaluateLegacyPositioning(texts = []) {
  const passed = texts.some(({ text, lang }) => hasCompanyDefinition(text, lang));
  return passed
    ? { passed: true, reason: "", code: "legacy_definition", confidence: 0, evidenceUrls: [], legacy: true }
    : failed("legacy_unverified", "公司定位需重新整理并绑定来源", true);
}

function readPositioningAssessment(candidate = {}) {
  const value = candidate.positioningAssessment || candidate.aiNormalization?.positioningAssessment || {};
  return normalizePositioningAssessment(value);
}

function positioningTexts(candidate = {}) {
  return [
    [candidate.oneLinerEn, "en"],
    [candidate.oneLinerZh, "zh"],
    [candidate.descriptionZh, "zh"],
    [candidate.descriptionEn, "en"]
  ].flatMap(([value, lang]) => {
    const text = cleanText(value, 500);
    return text ? [{ text, lang }] : [];
  });
}

function positioningFailureMessage(kind = "") {
  if (kind === "financing_only") return "公司定位仅描述融资事件";
  if (kind === "slogan") return "公司定位是宣传口号，未说明业务/产品";
  if (kind === "insufficient_evidence") return "公司定位缺少来源证据";
  return "公司定位需说明业务/产品";
}

function failed(code, reason, legacy = false) {
  return { passed: false, reason, code, confidence: 0, evidenceUrls: [], legacy };
}

function failedFromAssessment(assessment = {}, reason, code = assessment.kind) {
  return {
    passed: false,
    reason,
    code,
    confidence: assessment.confidence,
    evidenceUrls: assessment.evidenceUrls,
    legacy: false
  };
}

function isNewsHeadlineLike(value) {
  const text = cleanText(value, 500);
  if (!text) return false;
  return /\b(raises?|raised|raising|lands?|landed|secures?|secured|closes?|closed|announces?|announced|funding|financing|series\s+[a-j]|seed round|led by|participated in)\b/i.test(text)
    || /(?:完成|获得|获|宣布|取得|拿到)[^。！？!?；;]{0,60}(?:融资|投资)|本轮融资|融资金额|领投|跟投|投资方/.test(text);
}

function hasCompanyDefinition(value, lang = "en") {
  const text = cleanText(value, 500);
  if (!text) return false;
  if (lang === "zh") {
    return /(?:是|为)一家[^。！？!?；;]{0,90}(?:公司|企业|服务商|供应商|平台|厂商)|(?:专注|聚焦|面向|提供|开发|构建|运营|帮助)[^。！？!?；;]{0,100}(?:产品|服务|解决方案|平台|软件|工具|系统|技术|模型|机器人|AI\s*大脑|智能大脑)/i.test(text);
  }
  return /\b(?:is|builds|develops|provides|offers|operates|helps|uses|creates|makes|building|developing)\b[^.!?]{0,140}\b(?:company|startup|platform|software|service|tool|technology|solution|developer|provider|system|product|model|foundation model|robot|robotics|AI brain|brain)\b/i.test(text);
}

function cleanUrls(value) {
  const values = Array.isArray(value) ? value : (value ? [value] : []);
  return Array.from(new Set(values.map((item) => cleanUrl(item)).filter(Boolean))).slice(0, 8);
}

function cleanUrl(value) {
  const text = cleanText(value, 500);
  if (!text) return "";
  try {
    const url = new URL(text);
    return /^https?:$/.test(url.protocol) ? url.toString().replace(/\/$/, "") : "";
  } catch {
    return "";
  }
}

function cleanText(value, maxLength) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function clampConfidence(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(1, Number(number.toFixed(2))));
}

module.exports = {
  evaluateBusinessPositioning,
  hasCompanyDefinition,
  isNewsHeadlineLike,
  normalizePositioningAssessment
};
