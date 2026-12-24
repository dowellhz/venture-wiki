"use strict";

function selectTargets(records = [], options = {}) {
  const idSet = new Set(options.ids.map(normalizeLookup));
  const nameSet = new Set(options.names.map(normalizeLookup));
  let targets = records.filter((company) => {
    if (idSet.size || nameSet.size) {
      const names = [company.id, company.title, company.nameEn, company.companyName].map(normalizeLookup);
      return names.some((name) => idSet.has(name) || nameSet.has(name));
    }
    return options.all || needsFinancingSupplement(company);
  });
  if (options.limit) targets = targets.slice(0, options.limit);
  return targets;
}

function needsFinancingSupplement(company = {}) {
  const latest = String(company.fundingRound || "").toLowerCase();
  const fundingEvents = Array.isArray(company.fundingEvents) ? company.fundingEvents.length : 0;
  const historyCount = financingHistoryEvents(company).length;
  if (/series\s+[b-j]|[b-j]轮|series\s+a\s+extension/.test(latest) && historyCount <= 1) return true;
  if (/series\s+[c-j]|[c-j]轮/.test(latest) && historyCount < 3) return true;
  if ((company.fundingAmount || company.fundingRound) && !fundingEvents) return true;
  return false;
}

function companyToCandidate(company = {}, sources = []) {
  return {
    ...company,
    id: company.id,
    usCompanyId: company.id,
    publishedUsCompanyId: company.id,
    nameEn: company.nameEn || company.title || company.companyName || "",
    companyName: company.companyName || company.title || company.nameEn || "",
    sourceTitle: company.sourceTitle || company.title || "",
    sourceUrl: company.sourceUrl || sources[0]?.url || company.website || "",
    sourceExcerpt: company.sourceExcerpt || company.summary || "",
    sourceSummary: company.sourceSummary || company.summary || "",
    sourceMaterials: [
      ...(Array.isArray(company.sourceMaterials) ? company.sourceMaterials : []),
      ...sources.map((source) => ({
        title: source.title,
        url: source.url,
        sourceTitle: source.title,
        sourceUrl: source.url,
        sourceType: source.sourceType,
        text: source.text || source.rawText || source.content || ""
      }))
    ]
  };
}

function summarizeFinancing(company = {}, sources = []) {
  const events = Array.isArray(company.fundingEvents) ? company.fundingEvents : [];
  const history = financingHistoryEvents(company);
  return {
    fundingRound: company.fundingRound || "",
    fundingAmount: company.fundingAmount || "",
    investors: company.investors || "",
    fundingEvents: events.map((event) => ({
      date: event.date || "",
      round: event.round || "",
      amount: event.amount || "",
      investors: event.investors || "",
      sourceUrl: event.sourceUrl || ""
    })),
    historyRounds: history.map((event) => ({
      date: event.date || "",
      round: event.round || event.stage || event["轮次"] || "",
      amount: event.amount || event["金额"] || "",
      investors: event.investors || event["投资方"] || ""
    })),
    sourceCount: sources.length
  };
}

function financingHistoryEvents(company = {}) {
  const block = company.formattedSections?.["融资历史"] || {};
  return [
    ...(Array.isArray(block.events) ? block.events : []),
    ...(Array.isArray(block.rounds) ? block.rounds : [])
  ];
}

function hasFinancingChange(before = {}, after = {}) {
  return JSON.stringify(before.fundingEvents) !== JSON.stringify(after.fundingEvents)
    || JSON.stringify(before.historyRounds) !== JSON.stringify(after.historyRounds)
    || before.fundingRound !== after.fundingRound
    || before.fundingAmount !== after.fundingAmount
    || before.investors !== after.investors;
}

function mergeFinancingEvents(previous = [], next = []) {
  const merged = [];
  const seen = new Set();
  for (const event of [...(Array.isArray(previous) ? previous : []), ...(Array.isArray(next) ? next : [])]) {
    const normalized = normalizeFundingEvent(event);
    const key = [
      normalizeLookup(normalized.round),
      normalizeFundingAmountKey(normalized.amount)
    ].join("|");
    if (!key.replace(/\|/g, "") || seen.has(key)) continue;
    seen.add(key);
    merged.push(normalized);
  }
  return merged.slice(0, 20);
}

function resetGeneratedFinancingSections(company = {}) {
  company.sections = { ...(company.sections || {}) };
  delete company.sections["本轮融资"];
  delete company.sections["融资历史"];
  company.formattedSections = { ...(company.formattedSections || {}) };
  delete company.formattedSections["本轮融资"];
  delete company.formattedSections["融资历史"];
  company.companyIntroData = { ...(company.companyIntroData || {}) };
  if (company.companyIntroData.financing) {
    company.companyIntroData.financing = {
      ...company.companyIntroData.financing,
      rounds: []
    };
  }
  return company;
}

function normalizeFundingEvent(event = {}) {
  return {
    ...event,
    date: String(event.date || "").trim(),
    round: String(event.round || event.stage || event["轮次"] || "").trim(),
    amount: String(event.amount || event["金额"] || "").trim(),
    investors: Array.isArray(event.investors) ? event.investors.filter(Boolean).join(", ") : String(event.investors || event["投资方"] || "").trim(),
    valuation: String(event.valuation || event["估值"] || "").trim(),
    sourceUrl: String(event.sourceUrl || event.url || "").trim(),
    sourceTitle: String(event.sourceTitle || event.title || "").trim()
  };
}

function normalizeFundingAmountKey(value = "") {
  return String(value || "")
    .toLowerCase()
    .replace(/[,，\s]/g, "")
    .replace(/\$([0-9]+(?:\.[0-9]+)?)m(?:illion)?\b/g, (_, number) => `$${Math.round(Number(number) * 1000000)}`)
    .replace(/\$([0-9]+(?:\.[0-9]+)?)b(?:illion)?\b/g, (_, number) => `$${Math.round(Number(number) * 1000000000)}`)
    .replace(/usd/g, "$")
    .trim();
}

function normalizeLookup(value = "") {
  return String(value || "").trim().toLowerCase();
}

function readPositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function id(prefix = "id") {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

module.exports = {
  companyToCandidate,
  hasFinancingChange,
  id,
  mergeFinancingEvents,
  needsFinancingSupplement,
  readPositiveInt,
  resetGeneratedFinancingSections,
  selectTargets,
  summarizeFinancing
};
