"use strict";

const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  RADAR_WORKFLOW_EVENTS,
  radarCandidateWorkflowPatch
} = require("../shared/radar-candidate-workflow-state-machine.js");
const {
  collectSourceUrls,
  normalizeName
} = require("../us-company/existing-company-match-service.js");

const EXISTING_OVERSEAS_COMPANY_ARCHIVE_REASON = "existing-overseas-company";

function createFinancingOverseasDuplicateGuardService(deps = {}) {
  const readUsCompanyRecords = deps.readUsCompanyRecords;
  const persistCandidate = deps.persistCandidate;
  const audit = createAuditRecorder(deps.appendAuditEvent || deps.stateStore?.appendAuditEvent);
  const now = deps.now || (() => new Date());

  async function archiveExistingOverseasCompanies(state = {}) {
    const candidates = Array.isArray(state.financingRadar?.candidates)
      ? state.financingRadar.candidates
      : [];
    const eligible = candidates.filter(isOverseasDuplicateCheckCandidate);
    if (!eligible.length || typeof readUsCompanyRecords !== "function") return state;

    const companies = await readUsCompanyRecords();
    if (!Array.isArray(companies) || !companies.length) return state;

    const timestamp = now().toISOString();
    const matches = new Map();
    for (const candidate of eligible) {
      const match = findStrongOverseasCompanyMatch(candidate, companies);
      if (match) matches.set(candidateIdentity(candidate), match);
    }
    if (!matches.size) return state;

    const nextCandidates = candidates.slice();
    const nextRadar = {
      ...(state.financingRadar || {}),
      candidates: nextCandidates,
      updatedAt: timestamp
    };
    for (const [candidateId, match] of matches) {
      const candidate = eligible.find((item) => candidateIdentity(item) === candidateId);
      const patch = archiveCandidate(candidate, match, timestamp);
      const saved = await persistCandidate(candidate, patch);
      nextCandidates[candidates.indexOf(candidate)] = saved && typeof saved === "object" ? saved : patch;
      await audit.record("financing.radar.auto_ingest.existing_overseas_company", {
        actor: "融资雷达后台",
        candidateId: candidate?.id || "",
        companyName: candidate?.companyName || "",
        sourceUrl: candidate?.sourceUrl || "",
        overseasCompanyId: match.company.id || "",
        overseasCompanyTitle: match.company.title || match.company.nameEn || "",
        matchBasis: match.basis,
        fundingAmountUsd: match.amountUsd
      });
    }
    return { ...state, financingRadar: nextRadar };
  }

  return { archiveExistingOverseasCompanies };
}

function findStrongOverseasCompanyMatch(candidate = {}, companies = []) {
  const matches = [];
  for (const company of companies) {
    if (!isActiveOverseasCompany(company) || !companyNamesMatch(candidate, company)) continue;
    const sharedSources = collectSourceUrls(candidate).filter((url) => collectSourceUrls(company).includes(url));
    if (sharedSources.length) {
      matches.push({ company, basis: "exact_source_url", amountUsd: normalizeUsdAmount(candidate.amount) });
      continue;
    }
    const financingMatch = findMatchingFinancingEvent(candidate, company);
    if (financingMatch) matches.push({ company, ...financingMatch });
  }
  return matches.length === 1 ? matches[0] : null;
}

function findMatchingFinancingEvent(candidate = {}, company = {}) {
  const candidateAmount = normalizeUsdAmount(candidate.amount || candidate.financingAmount || candidate.fundingAmount);
  if (!candidateAmount) return null;
  const candidateRound = normalizeFundingRound(candidate.round || candidate.financingRound || candidate.fundingRound);
  for (const event of collectCompanyFinancingEvents(company)) {
    const amount = normalizeUsdAmount(event.amount || event.financingAmount || event.fundingAmount);
    if (!amount || !amountsMatch(candidateAmount, amount)) continue;
    const round = normalizeFundingRound(event.round || event.financingRound || event.fundingRound);
    if (candidateRound && round && candidateRound !== round) continue;
    if (!datesCompatible(candidate.financingDate || candidate.fundingDate, event.date || event.financingDate || event.fundingDate)) continue;
    return {
      basis: candidateRound && round ? "name_funding_amount_round" : "name_funding_amount",
      amountUsd: candidateAmount
    };
  }
  return null;
}

function collectCompanyFinancingEvents(company = {}) {
  const rows = [
    { amount: company.fundingAmount, round: company.fundingRound, date: company.fundingDate },
    company.currentFunding,
    company.latestFunding,
    ...(Array.isArray(company.canonicalFundingEvents) ? company.canonicalFundingEvents : []),
    ...(Array.isArray(company.fundingEvents) ? company.fundingEvents : []),
    ...(Array.isArray(company.fundingHistory) ? company.fundingHistory : []),
    ...(Array.isArray(company.financingHistory) ? company.financingHistory : []),
    ...(Array.isArray(company.fundingRounds) ? company.fundingRounds : [])
  ];
  return rows.filter((item) => item && typeof item === "object");
}

function companyNamesMatch(candidate = {}, company = {}) {
  const candidateNames = identityNameKeys([
    candidate.companyName,
    candidate.nameEn,
    ...(Array.isArray(candidate.aliases) ? candidate.aliases : [])
  ]);
  const companyNames = identityNameKeys([
    company.title,
    company.name,
    company.nameEn,
    company.englishName,
    ...(Array.isArray(company.aliases) ? company.aliases : []),
    ...(Array.isArray(company.englishAliases) ? company.englishAliases : [])
  ]);
  return candidateNames.some((name) => companyNames.includes(name));
}

function identityNameKeys(values = []) {
  const keys = new Set();
  for (const value of values.map((item) => String(item || "").trim()).filter(Boolean)) {
    const normalized = normalizeName(value);
    if (normalized) keys.add(normalized);
    const withoutDescriptor = normalizeName(value.replace(
      /\s+(?:systems?|technolog(?:y|ies)|labs?|robotics)$/i,
      ""
    ));
    if (withoutDescriptor && withoutDescriptor !== normalized) keys.add(withoutDescriptor);
    if (/(?:\.ai|\s+ai)$/i.test(value)) {
      const withoutAi = normalizeName(value.replace(/(?:\.ai|\s+ai)$/i, ""));
      if (withoutAi) keys.add(withoutAi);
    }
  }
  return Array.from(keys);
}

function normalizeUsdAmount(value = "") {
  const text = String(value || "").trim().toLowerCase().replace(/[,，\s]/g, "");
  if (!text || !/(?:\$|usd|us\$|美元|美金)/i.test(text)) return 0;
  const chinese = text.match(/([0-9]+(?:\.[0-9]+)?)(亿|万)?(?:美元|美金)/);
  if (chinese) {
    const multiplier = chinese[2] === "亿" ? 100_000_000 : chinese[2] === "万" ? 10_000 : 1;
    return Number(chinese[1]) * multiplier;
  }
  const english = text.match(/(?:us)?\$?([0-9]+(?:\.[0-9]+)?)(billion|bn|b|million|mn|m|thousand|k)?/i);
  if (!english) return 0;
  const unit = String(english[2] || "").toLowerCase();
  const multiplier = /^(?:billion|bn|b)$/.test(unit) ? 1_000_000_000
    : /^(?:million|mn|m)$/.test(unit) ? 1_000_000
      : /^(?:thousand|k)$/.test(unit) ? 1_000
        : 1;
  return Number(english[1]) * multiplier;
}

function normalizeFundingRound(value = "") {
  const text = String(value || "").trim().toLowerCase();
  if (!text || /^(?:融资|新一轮融资|战略融资|venture round|funding)$/i.test(text)) return "";
  const series = text.match(/(?:series\s*|pre[-\s]?)([a-h])|([a-h])(?:\+)?轮/i);
  if (series) return `series_${series[1] || series[2]}`;
  if (/种子|seed/.test(text)) return "seed";
  if (/天使|angel/.test(text)) return "angel";
  return text.replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "");
}

function amountsMatch(left, right) {
  return Math.abs(left - right) <= Math.max(1, Math.max(left, right) * 0.001);
}

function datesCompatible(left, right) {
  const leftMs = Date.parse(String(left || ""));
  const rightMs = Date.parse(String(right || ""));
  if (!Number.isFinite(leftMs) || !Number.isFinite(rightMs)) return true;
  return Math.abs(leftMs - rightMs) <= 7 * 24 * 60 * 60 * 1000;
}

function isOverseasDuplicateCheckCandidate(candidate = {}) {
  return Boolean(candidate.companyName)
    && !candidate.entryId
    && !candidate.autoIngestEntryId
    && candidate.autoIngestStatus !== "succeeded"
    && candidate.autoIngestStatus !== "suppressed"
    && candidate.status !== "已归档"
    && !candidate.archivedAt
    && !candidate.archiveReason;
}

function isActiveOverseasCompany(company = {}) {
  return Boolean(company?.id) && company.status !== "已归档" && !company.archivedAt;
}

function archiveCandidate(candidate, match, timestamp) {
  const title = match.company.title || match.company.nameEn || "";
  return {
    ...candidate,
    status: "已归档",
    autoIngestStatus: "suppressed",
    autoIngestDisposition: EXISTING_OVERSEAS_COMPANY_ARCHIVE_REASON,
    autoIngestFailureCategory: "",
    autoIngestAt: timestamp,
    autoIngestJobId: "",
    autoIngestError: `海外公司库已存在同一融资主体（${title}），不重复创建中文公司条目。`,
    autoIngestNextRetryAt: "",
    archivedAt: timestamp,
    archiveReason: EXISTING_OVERSEAS_COMPANY_ARCHIVE_REASON,
    linkedUsCompanyId: match.company.id || "",
    linkedUsCompanyTitle: title,
    autoIngestBlock: {
      blocked: true,
      code: EXISTING_OVERSEAS_COMPANY_ARCHIVE_REASON,
      label: "海外公司库已存在",
      detail: `已关联海外公司：${title}`,
      severity: "info"
    },
    ...radarCandidateWorkflowPatch(candidate, RADAR_WORKFLOW_EVENTS.ARCHIVED, { updatedAt: timestamp })
  };
}

function candidateIdentity(candidate = {}) {
  return String(candidate.storageKey || candidate.id || `${candidate.companyName}|${candidate.sourceUrl || ""}`).trim();
}

module.exports = {
  EXISTING_OVERSEAS_COMPANY_ARCHIVE_REASON,
  companyNamesMatch,
  createFinancingOverseasDuplicateGuardService,
  findStrongOverseasCompanyMatch,
  normalizeFundingRound,
  normalizeUsdAmount
};
