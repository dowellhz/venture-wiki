"use strict";

function buildCompanyLookup(entries = []) {
  const byId = new Map();
  const byTitle = new Map();
  const companies = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (entry?.type !== "公司") continue;
    companies.push(entry);
    if (entry.id) byId.set(String(entry.id), entry);
    const title = normalizeName(entry.title);
    if (title) byTitle.set(title, entry);
    for (const alias of Array.isArray(entry.companyAliases) ? entry.companyAliases : []) {
      const key = normalizeName(alias);
      if (key && !byTitle.has(key)) byTitle.set(key, entry);
    }
  }
  return { byId, byTitle, companies };
}

function inheritIndustryCategories(entry = {}, companyLookup = buildCompanyLookup([])) {
  if (hasUsefulIndustryCategories(entry.personProfile?.industryCategories) && !hasNoisyIndustryCategories(entry.personProfile?.industryCategories)) return [];
  const companies = candidateCompaniesForPerson(entry, companyLookup);
  for (const company of companies) {
    const categories = companyIndustryCategories(company);
    if (categories.length) return categories;
  }
  return [];
}

function hasUsefulIndustryCategories(categories) {
  return Array.isArray(categories)
    && categories.some((item) => item && (String(item.level1 || "").trim() || String(item.level2 || "").trim()));
}

function hasNoisyIndustryCategories(categories) {
  return Array.isArray(categories)
    && categories.some((item) => /一级类目|二级类目|所属行业|行业|投资领域/.test(`${item?.level1 || ""}${item?.level2 || ""}`));
}

function candidateCompaniesForPerson(entry = {}, companyLookup = buildCompanyLookup([])) {
  const result = [];
  const seen = new Set();
  const add = (company) => {
    if (!company) return;
    const key = company.id || company.title;
    if (!key || seen.has(key)) return;
    seen.add(key);
    result.push(company);
  };

  for (const relation of Array.isArray(entry.personProfile?.companyRelations) ? entry.personProfile.companyRelations : []) {
    add(companyLookup.byId.get(String(relation.companyEntryId || relation.companyId || "")));
    add(companyLookup.byTitle.get(normalizeName(relation.companyName || relation.organization || "")));
  }
  for (const company of Array.isArray(entry.personProfile?.currentCompanies) ? entry.personProfile.currentCompanies : []) {
    add(companyLookup.byId.get(String(company.companyEntryId || company.companyId || "")));
    add(companyLookup.byTitle.get(normalizeName(company.name || company.companyName || company.organization || "")));
  }
  const text = normalizeName([
    entry.summary,
    entry.sections?.当前身份,
    entry.sections?.人物简介,
    entry.personProfile?.currentIdentity
  ].filter(Boolean).join("\n"));
  if (text) {
    for (const company of companyLookup.companies || []) {
      const title = normalizeName(company.title);
      if (title.length >= 2 && text.includes(title)) add(company);
    }
  }
  return result;
}

function companyIndustryCategories(company = {}) {
  const structured = [
    company.industryCategories,
    company.companyProfile?.industryCategories,
    company.companyIntroData?.industryCategories
  ].find(hasUsefulIndustryCategories);
  if (structured) return normalizeIndustryCategoryList(structured);

  const text = [
    company.industry,
    company.companyProfile?.industry,
    company.companyIntroData?.industry,
    company.companyIntroData?.basicInfo?.industry,
    company.sections?.投资领域,
    company.sections?.所属行业,
    company.sections?.行业
  ].find((value) => String(value || "").trim());
  return parseIndustryText(text);
}

function normalizeIndustryCategoryList(categories = []) {
  return repairCategoryPairs((categories || []).map((item) => ({
    level1: normalizeIndustryText(item?.level1 || item?.primary || item?.category || ""),
    level2: normalizeIndustryText(item?.level2 || item?.secondary || item?.subcategory || "")
  })));
}

function repairCategoryPairs(categories = []) {
  const result = [];
  const seen = new Set();
  let pendingLevel1 = "";
  for (const item of categories || []) {
    let level1 = normalizeIndustryText(item?.level1 || "");
    let level2 = normalizeIndustryText(item?.level2 || "");
    if (isIndustryLabel(level1) && level2) {
      if (pendingLevel1) level1 = pendingLevel1;
      else {
        pendingLevel1 = "";
        continue;
      }
    } else if (!level1 && level2 && pendingLevel1) {
      level1 = pendingLevel1;
    } else if (level1 && !level2) {
      pendingLevel1 = level1;
      continue;
    }
    if (!level1 && !level2) continue;
    const key = `${level1}:${level2}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ level1, level2 });
    pendingLevel1 = "";
  }
  return result.slice(0, 3);
}

function parseIndustryText(value = "") {
  const text = String(value || "").replace(/\[[^\]]+\]/g, "").replace(/\s+/g, " ").trim();
  if (!text) return [];
  const explicit = parseExplicitIndustryText(text);
  if (explicit.length) return explicit;
  const result = [];
  let currentLevel1 = "";
  for (const segment of text.split(/[；;\n]+/)) {
    const raw = String(segment || "").trim();
    const isLevel1Segment = /^一级类目\s*[:：]/.test(raw);
    const isLevel2Segment = /^二级类目\s*[:：]/.test(raw);
    const cleaned = normalizeIndustryText(raw);
    if (!cleaned) continue;
    if (isLevel1Segment) {
      currentLevel1 = cleaned;
      continue;
    }
    if (isLevel2Segment && currentLevel1) {
      result.push({ level1: currentLevel1, level2: cleaned });
      currentLevel1 = "";
      continue;
    }
    const [level1, ...rest] = cleaned.split(/[：:、/，,]/).map(normalizeIndustryText).filter(Boolean);
    const level2 = rest.join("、");
    if (level1) result.push({ level1, level2 });
  }
  return repairCategoryPairs(result);
}

function parseExplicitIndustryText(text = "") {
  const result = [];
  const regex = /一级类目\s*[:：]\s*([^；;\n]+)[；;\s,，]+二级类目\s*[:：]\s*([^；;\n]+)/g;
  let match;
  while ((match = regex.exec(text))) {
    const level1 = normalizeIndustryText(match[1]);
    const level2 = normalizeIndustryText(match[2]);
    if (level1 || level2) result.push({ level1, level2 });
  }
  return repairCategoryPairs(result);
}

function isIndustryLabel(value = "") {
  return /^(一级类目|二级类目|所属行业|行业|投资领域)$/.test(String(value || "").trim());
}

function normalizeIndustryText(value = "") {
  return String(value || "")
    .replace(/^[-*]\s*/, "")
    .replace(/\s+(一级类目|二级类目)\s*[:：].*$/g, "")
    .replace(/^(一级类目|二级类目|所属行业|行业|投资领域)\s*[:：/]\s*/g, "")
    .replace(/\s+(一级类目|二级类目|所属行业|行业|投资领域)$/g, "")
    .replace(/^(一级类目|二级类目|所属行业|行业|投资领域)$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeName(value = "") {
  return String(value || "").replace(/\s+/g, "").trim().toLowerCase();
}

module.exports = {
  buildCompanyLookup,
  inheritIndustryCategories,
  normalizeIndustryCategoryList
};
