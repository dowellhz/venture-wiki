const {
  buildBasicInfoSectionData,
  normalizeBasicInfoDataStructure
} = require("../shared-company/company-intro-schema.js");
const {
  buildFinancingSectionData,
  normalizeFinancingDataStructure
} = require("../shared-company/company-financing-data-service.js");
const {
  BASIC_INFO_SECTION,
  CURRENT_FINANCING_SECTION,
  FINANCING_HISTORY_SECTION,
  buildUsCompanyFinancingRounds,
  cleanUsCompanyOptionalValue
} = require("./profile-core-sections.js");

function buildUsCompanyFormattedSections(company = {}, sections = {}, companyIntroData = {}) {
  const next = sanitizeFormattedSections(company.formattedSections);
  const basicInfo = buildBasicInfoSectionData(companyIntroData, { title: company.title || company.nameEn || company.companyName || "" });
  if (basicInfo) next[BASIC_INFO_SECTION] = basicInfo;
  const rounds = buildUsCompanyFinancingRounds(company);
  const financingData = rounds.length ? { kind: "financingData", rounds } : null;
  for (const section of [CURRENT_FINANCING_SECTION, FINANCING_HISTORY_SECTION]) {
    if (financingData) next[section] = normalizeFinancingDataStructure({ ...financingData, section }, { section });
    else {
      const parsed = buildFinancingSectionData(sections[section], null, { section });
      if (parsed) next[section] = parsed;
    }
  }
  return Object.keys(next).length ? next : {};
}

function sanitizeFormattedSections(value = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const next = {};
  const basic = value[BASIC_INFO_SECTION];
  const normalizedBasic = normalizeBasicInfoDataStructure(basic);
  if (normalizedBasic) next[BASIC_INFO_SECTION] = normalizedBasic;
  for (const section of [CURRENT_FINANCING_SECTION, FINANCING_HISTORY_SECTION]) {
    const financing = sanitizeFinancingData(normalizeFinancingDataStructure(value[section], { section }), { section });
    if (financing) next[section] = financing;
  }
  return next;
}

function sanitizeFinancingData(value, options = {}) {
  if (!value || typeof value !== "object") return null;
  const rounds = (Array.isArray(value.rounds) ? value.rounds : [])
    .map((round) => ({
      ...round,
      date: cleanUsCompanyOptionalValue(round.date),
      round: cleanUsCompanyOptionalValue(round.round),
      amount: cleanUsCompanyOptionalValue(round.amount),
      investors: cleanUsCompanyOptionalValue(round.investors),
      valuation: cleanUsCompanyOptionalValue(round.valuation),
      useOfFunds: cleanUsCompanyOptionalValue(round.useOfFunds)
    }))
    .filter((round) => round.date || round.round || round.amount || round.investors || round.valuation || round.useOfFunds);
  if (!rounds.length) return null;
  return normalizeFinancingDataStructure({ ...value, rounds, section: value.section || options.section }, options);
}

module.exports = { buildUsCompanyFormattedSections };
