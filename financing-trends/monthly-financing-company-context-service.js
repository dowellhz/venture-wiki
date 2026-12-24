"use strict";

const { normalizeCompanyName } = require("../shared/company-name-normalizer.js");

const DEFAULT_LIMITS = Object.freeze({
  maxCompanies: 12,
  maxFieldChars: 320,
  maxCompanyChars: 2200,
  maxTotalChars: 24000,
  maxSourcesPerCompany: 5
});

const COHORTS = Object.freeze([
  { key: "top_amount", label: "大额融资样本", field: "topAmountEvents", quota: 4 },
  { key: "early_stage", label: "早期融资样本", field: "earlyStageEvents", quota: 4 },
  { key: "recent", label: "近期代表样本", field: "recentEvents", quota: 4 }
]);

const PROFILE_FIELDS = Object.freeze([
  { key: "positioning", label: "公司定位", section: "公司定位", paths: [["positioning", "content"]] },
  { key: "coreBusiness", label: "核心业务", section: "核心业务", paths: [["coreBusiness", "content"]] },
  { key: "productsAndServices", label: "产品与服务", section: "产品与服务", paths: [["products", "content"]] },
  { key: "technology", label: "技术与能力", section: "技术与能力", paths: [["technology", "content"], ["technology", "overall"]] },
  { key: "businessModel", label: "商业模式", section: "商业模式", paths: [["businessModel", "content"]] },
  { key: "customersAndCases", label: "客户与案例", section: "客户与案例", paths: [["customers"]] },
  { key: "financialAndOperatingData", label: "财务与经营数据", section: "财务与经营数据", paths: [["progress", "financialMetrics"]] },
  { key: "operatingProgress", label: "经营进展", section: "经营进展", paths: [["progress"]] },
  { key: "risks", label: "风险与问题", section: "风险与问题", paths: [["risks", "content"]] },
  { key: "opinion", label: "观点", section: "观点", paths: [["opinion", "content"]] }
]);

function createMonthlyFinancingCompanyContextService({
  readUsCompanySourcesByCompanyIds = async () => [],
  limits = {}
} = {}) {
  const config = normalizeLimits(limits);

  async function buildCompanyContext({ digest = {}, entries = [], usCompanies = [], sources = [] } = {}) {
    const profiles = buildProfileIndexes(entries, usCompanies);
    const selectionResult = selectIngestedCompanies(digest, profiles, config.maxCompanies);
    const selection = selectionResult.companies;
    const warnings = [];
    if (selectionResult.nameCollisions.length) {
      warnings.push(`发现 ${selectionResult.nameCollisions.length} 组跨档案同名记录；未自动合并实体，资料包仅保留先选中的档案，等待独立实体核验。`);
    }
    let usSources = [];
    const usCompanyIds = selection
      .filter((item) => item.profileType === "us_company")
      .map((item) => item.profile.id);
    if (usCompanyIds.length) {
      try {
        usSources = await readUsCompanySourcesByCompanyIds(usCompanyIds);
      } catch (error) {
        warnings.push(`海外公司来源读取失败：${error.message || String(error)}`);
      }
    }

    const sourceIndexes = buildSourceIndexes(sources, usSources);
    const companies = [];
    let projectedChars = 0;
    for (const selected of selection) {
      const company = projectCompany(selected, sourceIndexes, config);
      const companyChars = JSON.stringify(company).length;
      if (companies.length && projectedChars + companyChars > config.maxTotalChars) break;
      companies.push(company);
      projectedChars += companyChars;
    }

    const allEvents = arrayOf(digest.allEvents);
    const linkedEvents = allEvents.map((event) => ({ event, resolved: resolveProfile(event, profiles) }))
      .filter((item) => item.resolved);
    const linkedEventCount = linkedEvents.length;
    const linkedCompanyCount = new Set(linkedEvents.map(({ resolved }) => (
      `${resolved.profileType}:${resolved.profile.id}`
    ))).size;
    if (!companies.length) warnings.push("本期融资样本没有通过 entryId 关联到已入库公司档案。公司分析只能使用融资事件与外部补充研究。");
    if (companies.length < selection.length) warnings.push(`公司资料包达到 ${config.maxTotalChars} 字符上限，省略 ${selection.length - companies.length} 家候选公司。`);

    return {
      version: 1,
      policy: "ingested_company_first",
      eventCount: allEvents.length,
      linkedEventCount,
      linkedCompanyCount,
      linkedEventRatio: allEvents.length ? linkedEventCount / allEvents.length : 0,
      selectedCompanyCount: selection.length,
      includedCompanyCount: companies.length,
      omittedCompanyCount: Math.max(0, linkedCompanyCount - companies.length),
      selectionCohorts: COHORTS.map(({ key, label }) => ({
        key,
        label,
        includedCount: companies.filter((company) => company.selectionReasons.includes(key)).length
      })),
      companies,
      warnings
    };
  }

  return { buildCompanyContext };
}

function selectIngestedCompanies(digest, profiles, maxCompanies) {
  const selected = new Map();
  const selectedNames = new Map();
  const nameCollisions = [];
  for (const cohort of COHORTS) {
    let added = 0;
    for (const event of arrayOf(digest[cohort.field])) {
      const resolved = resolveProfile(event, profiles);
      if (!resolved) continue;
      const key = `${resolved.profileType}:${resolved.profile.id}`;
      const existing = selected.get(key);
      if (existing) {
        if (!existing.selectionReasons.includes(cohort.key)) existing.selectionReasons.push(cohort.key);
        continue;
      }
      const nameKey = companyNameKey(event, resolved.profile);
      const sameNameKey = selectedNames.get(nameKey);
      if (nameKey && sameNameKey && sameNameKey !== key) {
        nameCollisions.push({ name: event.companyName || resolved.profile.title || "", kept: sameNameKey, omitted: key });
        continue;
      }
      if (selected.size >= maxCompanies || added >= cohort.quota) break;
      selected.set(key, { ...resolved, event, selectionReasons: [cohort.key] });
      if (nameKey) selectedNames.set(nameKey, key);
      added += 1;
    }
  }
  for (const event of arrayOf(digest.allEvents)) {
    if (selected.size >= maxCompanies) break;
    const resolved = resolveProfile(event, profiles);
    if (!resolved) continue;
    const key = `${resolved.profileType}:${resolved.profile.id}`;
    const nameKey = companyNameKey(event, resolved.profile);
    const sameNameKey = selectedNames.get(nameKey);
    if (nameKey && sameNameKey && sameNameKey !== key) {
      nameCollisions.push({ name: event.companyName || resolved.profile.title || "", kept: sameNameKey, omitted: key });
      continue;
    }
    if (!selected.has(key)) {
      selected.set(key, { ...resolved, event, selectionReasons: ["sample_coverage"] });
      if (nameKey) selectedNames.set(nameKey, key);
    }
  }
  return {
    companies: Array.from(selected.values()),
    nameCollisions: dedupeNameCollisions(nameCollisions)
  };
}

function companyNameKey(event, profile) {
  return normalizeCompanyName(event?.companyName || profile?.title || profile?.nameEn || profile?.companyName || "", {
    lowercase: true,
    normalizeUnicode: true,
    punctuation: "lookup"
  });
}

function dedupeNameCollisions(collisions) {
  const seen = new Set();
  return collisions.filter((collision) => {
    const key = `${collision.kept}|${collision.omitted}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function projectCompany(selected, sourceIndexes, config) {
  const { event, profile, profileType, selectionReasons } = selected;
  const sections = profile.sections && typeof profile.sections === "object" ? profile.sections : {};
  const structured = profile.companyIntroData && typeof profile.companyIntroData === "object"
    ? profile.companyIntroData
    : {};
  const fields = {};
  const summary = firstText([profile.summary, structured.oneLine, profile.description], config.maxFieldChars);
  if (summary) fields.summary = { label: "摘要", content: summary };
  for (const definition of PROFILE_FIELDS) {
    const content = firstText([
      sections[definition.section],
      ...definition.paths.map((path) => valueAtPath(structured, path))
    ], config.maxFieldChars);
    if (content) fields[definition.key] = { label: definition.label, content };
  }
  return capCompanyProjection({
    companyId: String(profile.id || "").trim(),
    companyName: String(event.companyName || profile.title || profile.nameEn || profile.companyName || "").trim(),
    region: String(event.region || "").trim(),
    profileType,
    selectionReasons,
    financingEvent: {
      eventId: String(event.id || "").trim(),
      date: String(event.financingDate || "").trim(),
      round: String(event.financingRound || "").trim(),
      amount: String(event.financingAmount || "").trim(),
      investors: arrayOf(event.investors).map((item) => String(item || "").trim()).filter(Boolean).slice(0, 12)
    },
    fields,
    sources: collectCompanySources(profile, profileType, event, sourceIndexes, config.maxSourcesPerCompany)
  }, config.maxCompanyChars);
}

function capCompanyProjection(company, maxChars) {
  if (JSON.stringify(company).length <= maxChars) return company;
  const fieldEntries = Object.entries(company.fields || {});
  const fields = {};
  for (const [key, field] of fieldEntries) {
    fields[key] = { ...field, content: compactText(field.content, 180) };
    if (JSON.stringify({ ...company, fields }).length > maxChars) delete fields[key];
  }
  return { ...company, fields };
}

function collectCompanySources(profile, profileType, event, indexes, limit) {
  const candidates = [];
  if (profileType === "wiki_entry") {
    for (const sourceId of arrayOf(profile.sourceIds)) {
      const source = indexes.wikiById.get(String(sourceId));
      if (source) candidates.push(source);
    }
  } else {
    candidates.push(...(indexes.usByCompanyId.get(String(profile.id)) || []));
  }
  for (const url of arrayOf(event.sourceUrls)) candidates.push({ url, title: "融资事件来源" });
  const seen = new Set();
  return candidates.flatMap((source) => {
    const url = firstUrl(source.url || source.path || source.sourceUrl);
    if (!url || seen.has(url)) return [];
    seen.add(url);
    return [{ title: compactText(source.title || source.sourceTitle || "来源", 100), url }];
  }).slice(0, limit);
}

function buildProfileIndexes(entries, usCompanies) {
  return {
    entriesById: new Map(arrayOf(entries).filter((item) => item?.id).map((item) => [String(item.id), item])),
    usCompaniesById: new Map(arrayOf(usCompanies).filter((item) => item?.id).map((item) => [String(item.id), item]))
  };
}

function resolveProfile(event, indexes) {
  const id = String(event?.entryId || "").trim();
  if (!id) return null;
  const preferUs = String(event.region || "").toUpperCase() === "OVERSEAS";
  const ordered = preferUs
    ? [["us_company", indexes.usCompaniesById], ["wiki_entry", indexes.entriesById]]
    : [["wiki_entry", indexes.entriesById], ["us_company", indexes.usCompaniesById]];
  for (const [profileType, index] of ordered) {
    const profile = index.get(id);
    if (profile) return { profile, profileType };
  }
  return null;
}

function buildSourceIndexes(wikiSources, usSources) {
  const usByCompanyId = new Map();
  for (const source of arrayOf(usSources)) {
    const companyId = String(source?.companyId || "").trim();
    if (!companyId) continue;
    if (!usByCompanyId.has(companyId)) usByCompanyId.set(companyId, []);
    usByCompanyId.get(companyId).push(source);
  }
  return {
    wikiById: new Map(arrayOf(wikiSources).filter((item) => item?.id).map((item) => [String(item.id), item])),
    usByCompanyId
  };
}

function firstText(values, maxChars) {
  for (const value of values) {
    const text = serializeField(value, maxChars);
    if (text) return text;
  }
  return "";
}

function serializeField(value, maxChars) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return compactText(value, maxChars);
  }
  if (Array.isArray(value)) return compactText(value.map((item) => serializeField(item, maxChars)).filter(Boolean).join("；"), maxChars);
  if (typeof value === "object") {
    return compactText(Object.entries(value)
      .map(([key, item]) => {
        const text = serializeField(item, maxChars);
        return text ? `${key}：${text}` : "";
      })
      .filter(Boolean)
      .join("；"), maxChars);
  }
  return "";
}

function valueAtPath(value, path) {
  return path.reduce((current, key) => current && typeof current === "object" ? current[key] : undefined, value);
}

function firstUrl(value) {
  const match = String(value || "").match(/https?:\/\/[^\s、,，;；]+/i);
  return match ? match[0].slice(0, 500) : "";
}

function compactText(value, maxChars) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, maxChars);
}

function arrayOf(value) {
  return Array.isArray(value) ? value : value === null || value === undefined ? [] : [value];
}

function normalizeLimits(limits) {
  return Object.fromEntries(Object.entries(DEFAULT_LIMITS).map(([key, fallback]) => {
    const value = Number(limits[key]);
    return [key, Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback];
  }));
}

module.exports = {
  createMonthlyFinancingCompanyContextService
};
