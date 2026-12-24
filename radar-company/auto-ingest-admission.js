"use strict";

const { isMissingInfoText } = require("../shared/no-evidence-text.js");
const { cleanCell } = require("./auto-ingest-text-utils.js");
const { hasFinancingHeadlineNoise } = require("./title-utils.js");
const { applyRadarCompanyNameNormalization, normalizeRadarCompanyName } = require("./radar-company-name-normalizer.js");
const { applyFinancingCandidateContract } = require("./financing-candidate-contract.js");
const { isCandidateAutoIngestSuppressed } = require("./auto-ingest-suppression.js");
const { inspectFinancingIngestAttemptBudget } = require("./financing-ingest-attempt-budget.js");

const FINANCING_ROUND_PATTERN = /(种子|天使|Pre[-\s]?[ABC]|[A-F]\+*轮|战略融资|股权融资|IPO|融资)/i;
const STRICT_FINANCING_ROUND_PATTERN = /(种子|天使|Pre[-\s]?[ABC]|[A-F]\+*轮|战略融资|股权融资|IPO|首轮融资|新一轮融资)/i;
const AMOUNT_OR_INVESTOR_PATTERN = /(\d+(?:\.\d+)?\s*(?:亿|万)(?:元|人民币|美元|美金)?|数亿元|数千万元|投资|领投|跟投|资本|基金|创投)/i;
const FINANCING_AMOUNT_PATTERN = /(?:(?:超|近|约)?\d+(?:\.\d+)?\s*(?:亿|万)(?:元|人民币|美元|美金|港元)?|数(?:十|百|千)?万|数亿|千万级|未透露)/i;
const INVESTOR_SIGNAL_PATTERN = /(投资方|领投|跟投|参投|资本|基金|创投|投资)/;
const FINANCING_DATE_SIGNAL_PATTERN = /(20\d{2}[-年\/.]\d{1,2}|近日|日前|今日|本月|上月)/;
const BUSINESS_DEFINITION_PATTERN = new RegExp([
  "(?:是|为)一家[^。；;]{0,80}(?:公司|企业|平台|服务商|供应商|厂商|品牌|产品|开发商|研发商|运营商|制造商|提供商|解决方案商|俱乐部|机构)",
  "(?:专注|聚焦|面向|提供|从事|研发|生产|销售|推出|开发|运营)[^。；;]{0,120}(?:产品|服务|解决方案|平台|技术|业务|设备|系统|工具|药物|疗法|模型)",
  "(?:专注|聚焦|面向|从事|研发|开发|运营)[^。；;]{0,80}(?:的|于)?[^。；;]{0,40}(?:股份有限公司|有限公司|公司|企业)"
].join("|"));

function shouldAutoIngestCandidate(candidate, existingEntries, config, findExistingCompany) {
  return inspectAutoIngestAdmission(candidate, existingEntries, config, findExistingCompany).ok;
}

function inspectAutoIngestAdmission(candidate, existingEntries, config = {}, findExistingCompany) {
  if (!candidate?.companyName) return reject("missing-company-name", candidate);
  if (candidate.autoIngestDisposition === "final") {
    return reject("auto-ingest-final-disposition", candidate, candidate.autoIngestError || "自动入库已终止");
  }
  if (isCandidateAutoIngestSuppressed(candidate)) {
    return reject("entry-deleted", candidate, candidate.autoIngestSuppression?.reason || "条目已删除，禁止自动重建");
  }
  if (["succeeded", "running", "failed"].includes(candidate.autoIngestStatus)) {
    return reject("auto-ingest-status-final", candidate);
  }
  const nameInspection = inspectAutoIngestCandidateName(candidate);
  if (!nameInspection.ok) return reject("invalid-company-name", candidate, nameInspection.reason);
  const correction = candidate.candidateNameCorrection || {};
  if (["failed", "uncertain", "needs-review"].includes(correction.status)) {
    return reject("candidate-name-verification-pending", candidate, correction.error || correction.reason || "候选公司名等待核验");
  }
  const normalizedCandidate = applyRadarCompanyNameNormalization(candidate).candidate;
  if (isSemanticNormalizationPending(normalizedCandidate)) {
    return reject(
      "semantic-normalization-pending",
      normalizedCandidate,
      normalizedCandidate.semanticNormalization?.warnings?.join("；") || "RSS 候选等待 AI 语义核验"
    );
  }
  const budget = inspectFinancingIngestAttemptBudget(candidate, config);
  if (!budget.ok) return reject("retry-attempts-exhausted", normalizedCandidate, budget.error);
  if (candidate.autoIngestStatus === "retrying") {
    const nextRetryAt = Date.parse(candidate.autoIngestNextRetryAt || "");
    if (Number.isFinite(nextRetryAt) && nextRetryAt > Date.now()) return reject("retry-not-due", normalizedCandidate);
  } else if (candidate.autoIngestStatus) {
    return reject("auto-ingest-status-blocked", normalizedCandidate);
  }
  if (!normalizedCandidate.sourceUrl || !/^https?:\/\//i.test(normalizedCandidate.sourceUrl)) {
    return reject("source-url-not-ready", normalizedCandidate);
  }
  if (!hasCredibleFinancingSignal(normalizedCandidate)) return reject("financing-signal-not-credible", normalizedCandidate);
  if (!hasAutoIngestReadySourceEvidence(normalizedCandidate, config)) {
    return reject("source-evidence-not-ready", normalizedCandidate);
  }
  if (!isCandidateInLookback(normalizedCandidate, config.lookbackDays)) return reject("outside-lookback-window", normalizedCandidate);
  const matched = typeof findExistingCompany === "function"
    ? findExistingCompany(normalizedCandidate.companyName, existingEntries || [])
    : null;
  if (matched && config.autoUpdateExisting !== true) return reject("existing-company", normalizedCandidate);
  return { ok: true, reason: "", candidate: normalizedCandidate };
}

function isSemanticNormalizationPending(candidate = {}) {
  const status = cleanCell(candidate.semanticNormalization?.status);
  return Boolean(status) && status !== "confirmed";
}

function inspectAutoIngestCandidateName(candidate = {}) {
  const normalized = normalizeRadarCompanyName(candidate);
  const companyName = cleanCell(normalized.companyName || candidate.companyName || "");
  if (!companyName) return { ok: false, reason: "候选公司名为空，停止自动入库。" };
  if (normalized.needsAi || hasFinancingHeadlineNoise(companyName)) {
    const reason = normalized.reason === "company-name-looks-like-description"
      ? "像公司描述短语"
      : "像融资新闻标题";
    return {
      ok: false,
      reason: `候选公司名「${cleanCell(candidate.companyName || companyName)}」${reason}，不是可直接入库的公司主体。`
    };
  }
  const contracted = applyFinancingCandidateContract({ ...candidate, companyName });
  if (!contracted.companyIngestValidation.ok) {
    return {
      ok: false,
      reason: contracted.companyIngestValidation.issues.map((issue) => issue.message || issue.code).join("；")
    };
  }
  return { ok: true, reason: "" };
}

function hasCredibleFinancingSignal(candidate) {
  const manualEvaluation = candidate.manualEvidenceEvaluation;
  if (manualEvaluation?.status === "succeeded" && manualEvaluation.ready === true) return true;
  const text = [candidate.round, candidate.amount, candidate.investors, candidate.summary].map(cleanCell).join(" ");
  const hasRound = FINANCING_ROUND_PATTERN.test(text);
  const hasAmountOrInvestor = AMOUNT_OR_INVESTOR_PATTERN.test(text);
  return hasRound && hasAmountOrInvestor;
}

function hasAutoIngestReadySourceEvidence(candidate = {}, config = {}) {
  const manualEvaluation = candidate.manualEvidenceEvaluation;
  if (manualEvaluation?.status === "succeeded" && manualEvaluation.ready === true) return true;
  const sourceText = cleanCell([candidate.sourceTitle, candidate.sourceText].filter(Boolean).join(" "));
  const minLength = Math.max(40, Number(config.autoIngestMinSourceTextLength || 50));
  if (sourceText.length < minLength) return false;
  if (isNoEvidenceRadarSourceText(sourceText)) return false;
  if (!hasBusinessDefinitionSignal(sourceText)) return false;
  return countFinancingFactKinds(candidate, sourceText) >= 2;
}

function isNoEvidenceRadarSourceText(value = "") {
  const text = cleanCell(value);
  if (!text) return true;
  return /未获得可直接引用的网页正文|仅作为待核验线索|不得当作已发布事实|系统已找到候选\s*URL/.test(text)
    || isMissingInfoText(text);
}

function hasBusinessDefinitionSignal(value = "") {
  const text = cleanCell(value);
  return BUSINESS_DEFINITION_PATTERN.test(text);
}

function countFinancingFactKinds(candidate = {}, sourceText = "") {
  const text = [candidate.financingDate, candidate.round, candidate.amount, candidate.investors, candidate.summary, sourceText].map(cleanCell).join(" ");
  const kinds = [
    FINANCING_DATE_SIGNAL_PATTERN.test(text),
    STRICT_FINANCING_ROUND_PATTERN.test(text),
    FINANCING_AMOUNT_PATTERN.test(text),
    INVESTOR_SIGNAL_PATTERN.test(text)
  ];
  return kinds.filter(Boolean).length;
}

function isCandidateInLookback(candidate, lookbackDays) {
  const dateText = cleanCell(candidate.financingDate);
  if (!dateText) return true;
  const match = dateText.match(/(20\d{2})[-年\/.](\d{1,2})(?:[-月\/.](\d{1,2}))?/);
  if (!match) return true;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3] || 1);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(date.getTime())) return true;
  const now = new Date();
  const start = Date.now() - Math.max(1, lookbackDays) * 24 * 60 * 60 * 1000;
  return date.getTime() >= start && date.getTime() <= now.getTime() + 24 * 60 * 60 * 1000;
}

function reject(reason, candidate, detail = "") {
  return { ok: false, reason, detail, candidate };
}

module.exports = {
  hasAutoIngestReadySourceEvidence,
  hasCredibleFinancingSignal,
  inspectAutoIngestCandidateName,
  inspectAutoIngestAdmission,
  isCandidateInLookback,
  shouldAutoIngestCandidate
};
