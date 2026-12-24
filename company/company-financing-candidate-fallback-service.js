"use strict";

const { createCompanyIngestCandidate } = require("./ingest-candidate-contract.js");
const {
  FINANCING_SECTIONS,
  financingDataToMarkdownText,
  hasValidFinancingData,
  normalizeFinancingDataStructure,
  buildFinancingSectionData
} = require("./formatting/company-financing-data-service.js");
const { normalizeFinancingRound } = require("../normalizers/financing-normalizer.js");
const { normalizeCompactCompanyName } = require("../shared/company-name-normalizer.js");

function createCompanyFinancingCandidateFallbackService() {
  function recover({ field = {}, material = {} } = {}) {
    const section = clean(field.name);
    if (!FINANCING_SECTIONS.has(section)) return null;
    const candidate = readCandidate(material);
    if (!candidate || hasRoundConflict(candidate)) return null;
    const formatted = normalizeFinancingDataStructure({
      kind: "financingData",
      section,
      events: [{
        type: "financing_round",
        date: candidate.financing.date,
        round: candidate.financing.round,
        amount: candidate.financing.amount,
        equityInvestors: candidate.financing.investors,
        sourceRefs: buildSourceRefs(candidate.source)
      }]
    }, { section });
    if (!hasValidFinancingData(formatted, { section })) return null;
    const text = financingDataToMarkdownText(formatted, { section });
    if (!text) return null;
    return {
      text,
      formatted,
      fieldValidation: {
        action: "accept",
        accepted: true,
        reason: "structured_financing_radar_candidate_fallback"
      },
      fieldRecovery: {
        kind: "structured_financing_radar_candidate",
        sourceUrl: candidate.source.url || ""
      }
    };
  }

  return { recover };
}

function recoverCompanyDraftFinancingFromCandidate({ draft = {}, candidate = {}, sourceText = "" } = {}) {
  if (!draft || typeof draft !== "object" || draft.type !== "公司") {
    return { changed: false, draft, recoveredSections: [] };
  }
  const material = {
    companyName: clean(candidate.companyName || draft.title),
    companyIngestCandidate: createCompanyIngestCandidate({
      ...(candidate.companyIngestCandidate || {}),
      companyName: clean(candidate.companyName || draft.title),
      rawCompanyName: clean(candidate.rawCompanyName || candidate.companyName || draft.title),
      displayName: clean(candidate.displayName || candidate.companyName || draft.title),
      source: {
        ...(candidate.companyIngestCandidate?.source || {}),
        url: clean(candidate.sourceUrl || candidate.companyIngestCandidate?.source?.url),
        title: clean(candidate.sourceTitle || candidate.companyIngestCandidate?.source?.title),
        text: clean(sourceText || candidate.sourceText || candidate.summary || candidate.companyIngestCandidate?.source?.text),
        provider: clean(candidate.sourceProvider || candidate.companyIngestCandidate?.source?.provider)
      },
      financing: {
        ...(candidate.companyIngestCandidate?.financing || {}),
        date: clean(candidate.financingDate || candidate.companyIngestCandidate?.financing?.date),
        round: clean(candidate.round || candidate.companyIngestCandidate?.financing?.round),
        amount: clean(candidate.amount || candidate.companyIngestCandidate?.financing?.amount),
        investors: clean(candidate.investors || candidate.companyIngestCandidate?.financing?.investors)
      }
    })
  };
  const service = createCompanyFinancingCandidateFallbackService();
  const sections = { ...(draft.sections || {}) };
  const formattedSections = { ...(draft.formattedSections || {}) };
  const recoveredSections = [];
  for (const section of FINANCING_SECTIONS) {
    const existing = buildFinancingSectionData(sections[section] || "", formattedSections[section], { section });
    const recovered = service.recover({ field: { name: section }, material });
    if (!recovered) continue;
    const next = hasValidFinancingData(existing, { section })
      ? mergeMissingCandidateFinancing(existing, recovered.formatted, section)
      : recovered.formatted;
    if (!next || financingDataToMarkdownText(existing, { section }) === financingDataToMarkdownText(next, { section })) {
      continue;
    }
    sections[section] = financingDataToMarkdownText(next, { section });
    formattedSections[section] = next;
    recoveredSections.push(section);
  }
  if (!recoveredSections.length) return { changed: false, draft, recoveredSections };
  return {
    changed: true,
    recoveredSections,
    draft: {
      ...draft,
      sections,
      formattedSections,
      financingRadarRecovery: {
        ...(draft.financingRadarRecovery || {}),
        kind: "structured_financing_radar_candidate",
        sourceUrl: material.companyIngestCandidate.source.url || "",
        recoveredSections
      }
    }
  };
}

function mergeMissingCandidateFinancing(existing, candidateData, section) {
  const current = normalizeFinancingDataStructure(existing, { section });
  const candidate = normalizeFinancingDataStructure(candidateData, { section });
  const candidateRound = candidate?.rounds?.[0];
  if (!current || !candidateRound?.date) return current;
  const candidateRoundName = normalizeFinancingRound(candidateRound.round);
  let changed = false;
  const rounds = current.rounds.map((round) => {
    const existingRoundName = normalizeFinancingRound(round.round);
    const sameRound = Boolean(candidateRoundName && existingRoundName && candidateRoundName === existingRoundName);
    if (!sameRound || clean(round.date)) return round;
    changed = true;
    return {
      ...round,
      date: candidateRound.date,
      sourceRefs: mergeSourceRefs(round.sourceRefs, candidateRound.sourceRefs)
    };
  });
  return changed ? normalizeFinancingDataStructure({ ...current, rounds }, { section }) : current;
}

function mergeSourceRefs(left, right) {
  const values = [...(Array.isArray(left) ? left : []), ...(Array.isArray(right) ? right : [])];
  const seen = new Set();
  return values.filter((item) => {
    const key = `${clean(item?.url)}|${clean(item?.quote)}`;
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function hasRoundConflict(candidate = {}) {
  const candidateRound = normalizeFinancingRound(candidate.financing?.round);
  if (!candidateRound) return false;
  const sourceData = buildFinancingSectionData(candidate.source?.text || "", null, {
    section: "融资历史"
  });
  const sourceRounds = (sourceData?.rounds || [])
    .map((round) => normalizeFinancingRound(round.round))
    .filter(Boolean);
  return sourceRounds.length > 0 && !sourceRounds.includes(candidateRound);
}

function readCandidate(material = {}) {
  const raw = material.companyIngestCandidate;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const candidate = createCompanyIngestCandidate(raw);
  if (!candidate.validation?.ok || !sameCompany(candidate.companyName, material.companyName)) return null;
  const financing = candidate.financing || {};
  if (![financing.date, financing.round, financing.amount, financing.investors].some(clean)) return null;
  return candidate;
}

function buildSourceRefs(source = {}) {
  const url = clean(source.url);
  if (!url) return [];
  return [{
    url,
    title: clean(source.title),
    quote: clean(source.text).slice(0, 500)
  }];
}

function sameCompany(left, right) {
  const a = normalizeCompactCompanyName(left);
  const b = normalizeCompactCompanyName(right);
  return Boolean(a && b && a === b);
}

function clean(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  createCompanyFinancingCandidateFallbackService,
  recoverCompanyDraftFinancingFromCandidate
};
