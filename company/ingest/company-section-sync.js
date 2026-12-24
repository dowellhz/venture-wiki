const {
  FINANCING_HISTORY_SECTION
} = require("../formatting/company-financing-data-service.js");
const { inferInvestmentField } = require("./ingest-investment-taxonomy.js");
const {
  collectCompanyIntroDataText,
  extractCompanySourceFacts,
  extractSentencesByPattern,
  formatSourceOperatingMetrics,
  isMissingCompanySectionValue
} = require("./company-source-metrics-extractor.js");

function syncCompanySectionsFromIntroData(sections = {}, companyIntroData = {}, deps = {}) {
  const { normalizer = {}, investmentFieldTaxonomy = [], intakeRules = {}, sourceText = "" } = deps;
  const next = { ...(sections || {}) };
  syncInvestmentSectionFromIntroData(next, companyIntroData, { normalizer, investmentFieldTaxonomy, intakeRules });
  const sourceFacts = extractCompanySourceFacts([sourceText, collectCompanyIntroDataText(companyIntroData)].filter(Boolean).join("\n"));
  syncCoreBusinessSectionFromIntroData(next, companyIntroData, { normalizer });
  syncFinancingSectionsFromIntroData(next, companyIntroData, { normalizer, sourceFacts });
  syncFinancialSectionFromIntroData(next, companyIntroData, { normalizer, sourceFacts });
  syncIndustryPositionSectionFromIntroData(next, companyIntroData, { normalizer });
  syncRecentUpdatesSectionFromIntroData(next, companyIntroData, { normalizer });
  return next;
}

function syncInvestmentSectionFromIntroData(sections = {}, companyIntroData = {}, { normalizer = {}, investmentFieldTaxonomy = [], intakeRules = {} } = {}) {
  const current = String(sections.投资领域 || "").trim();
  if (current && !isMissingCompanySectionValue(current, normalizer)) return sections;
  const industry = String(companyIntroData?.basicInfo?.所属行业 || "").trim();
  if (industry) {
    sections.投资领域 = industry;
    return sections;
  }
  const text = collectCompanyIntroDataText(companyIntroData);
  const inferred = inferInvestmentField(text, investmentFieldTaxonomy || [], intakeRules || {});
  if (inferred && !normalizer.isMissingInfo?.(inferred)) {
    sections.投资领域 = inferred;
    return sections;
  }
  return sections;
}

function syncFinancingSectionsFromIntroData(sections = {}, companyIntroData = {}, { normalizer = {}, sourceFacts = {} } = {}) {
  const financing = companyIntroData?.financing || {};
  const rounds = Array.isArray(financing.rounds) ? financing.rounds.filter(Boolean) : [];
  if (rounds.length) return sections;
  const currentHistory = String(sections[FINANCING_HISTORY_SECTION] || "").trim();
  if (currentHistory && !isMissingCompanySectionValue(currentHistory, normalizer)) return sections;
  if (sourceFacts.cumulativeFinancing) {
    sections[FINANCING_HISTORY_SECTION] = `官网/公开资料披露累计融资金额为${sourceFacts.cumulativeFinancing}，但当前来源未披露具体融资轮次、时间和投资方。`;
    return sections;
  }
  const content = String(financing.content || "").trim();
  if (!content) return sections;
  const financingFacts = extractSentencesByPattern(content, /融资|投资方|股东|估值/).filter((line) => !/最近一轮|本轮/.test(line));
  if (financingFacts.length) sections[FINANCING_HISTORY_SECTION] = financingFacts.join(" ");
  return sections;
}

function syncFinancialSectionFromIntroData(sections = {}, companyIntroData = {}, options = {}) {
  const { normalizer = {}, sourceFacts = {} } = options;
  const current = String(sections.财务与经营数据 || "").trim();
  if (current && !isMissingCompanySectionValue(current, normalizer)) return sections;
  const financialMetrics = companyIntroData?.progress?.financialMetrics || "";
  if (financialMetrics && !isMissingCompanySectionValue(financialMetrics, normalizer)) {
    sections.财务与经营数据 = financialMetrics;
    return sections;
  }
  const sourceMetrics = formatSourceOperatingMetrics(sourceFacts);
  if (sourceMetrics) {
    sections.财务与经营数据 = sourceMetrics;
    return sections;
  }
  const operatingFacts = extractSentencesByPattern(
    collectCompanyIntroDataText(companyIntroData),
    /研发中心|生产基地|GMP|平方米|平米|产能|员工|团队规模|客户数|订单|收入|营收|利润|现金流|专利/
  ).filter((line) => !/融资/.test(line));
  if (operatingFacts.length) sections.财务与经营数据 = operatingFacts.join(" ");
  return sections;
}

function syncCoreBusinessSectionFromIntroData(sections = {}, companyIntroData = {}, { normalizer = {} } = {}) {
  const current = String(sections.核心业务 || "").trim();
  if (current && !isMissingCompanySectionValue(current, normalizer)) return sections;
  const value = joinSectionFacts([
    companyIntroData?.products?.content,
    companyIntroData?.technology?.content,
    companyIntroData?.progress?.mainBusiness,
    companyIntroData?.progress?.productTechProjects
  ]);
  if (value && !isMissingCompanySectionValue(value, normalizer)) sections.核心业务 = value;
  return sections;
}

function syncIndustryPositionSectionFromIntroData(sections = {}, companyIntroData = {}, { normalizer = {} } = {}) {
  const current = String(sections.行业地位 || "").trim();
  if (current && !isMissingCompanySectionValue(current, normalizer)) return sections;
  const value = joinSectionFacts([companyIntroData?.market?.content]);
  if (value && !isMissingCompanySectionValue(value, normalizer)) sections.行业地位 = value;
  return sections;
}

function syncRecentUpdatesSectionFromIntroData(sections = {}, companyIntroData = {}, { normalizer = {} } = {}) {
  const current = String(sections.近期动态 || "").trim();
  if (current && !isMissingCompanySectionValue(current, normalizer)) return sections;
  const progress = companyIntroData?.progress || {};
  const value = joinSectionFacts([
    progress.overall,
    progress.marketCustomers,
    progress.productTechProjects,
    progress.managementTeam,
    progress.nextPlan
  ]);
  if (value && !isMissingCompanySectionValue(value, normalizer)) sections.近期动态 = value;
  return sections;
}

function joinSectionFacts(values = []) {
  const seen = new Set();
  return values
    .flat()
    .map((item) => String(item || "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .filter((item) => {
      const key = item.replace(/\s+/g, "");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .join(" ");
}

module.exports = {
  syncCompanySectionsFromIntroData,
  syncInvestmentSectionFromIntroData,
  syncFinancingSectionsFromIntroData,
  syncFinancialSectionFromIntroData,
  syncCoreBusinessSectionFromIntroData,
  syncIndustryPositionSectionFromIntroData,
  syncRecentUpdatesSectionFromIntroData
};
