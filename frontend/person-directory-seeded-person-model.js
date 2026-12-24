(function initWikiPersonDirectorySeededPersonModel(global) {
  const support = typeof require === "function"
    ? require("./person-directory-seeded-person-support.js")
    : global.WikiPersonDirectorySeededPersonSupport;
  const {
    aggregateCompanySectionItems, cleanAggregatedText, normalizePersonKey, stableSlug,
    dedupeStrings, cleanPersonName, isMissingInfoText, isUsablePersonName
  } = support;
  function create({ companyDirectoryModel, seededEvidence, isMeaningfulCategory = () => true } = {}) {
    function withSeededPersonEntries(state = {}) {
      const entries = Array.isArray(state.entries) ? state.entries : [];
      const storedPersonIds = new Set(entries.filter((entry) => entry?.type === "人物").map((entry) => entry.id));
      const storedPeople = entries.filter((entry) => entry?.type === "人物" && isUsablePersonName(entry.title));
      const seeded = buildSeededPersonEntries(state).filter((entry) => (
        !storedPersonIds.has(entry.id) && !storedPeople.some((person) => personEntriesOverlap(person, entry))
      ));
      if (!seeded.length) return state;
      return { ...state, entries: [...entries, ...seeded] };
    }

    function buildSeededPersonEntries(state = {}) {
      const taxonomy = companyDirectoryModel?.getCompanyTaxonomy?.(state) || [];
      const people = new Map();
      for (const company of Array.isArray(state.entries) ? state.entries : []) {
        if (company?.type !== "公司" || isUsCompanyEntry(company)) continue;
        const ceoNames = extractCeoNames(company);
        if (!ceoNames.length) continue;
        const categories = companyDirectoryModel?.getCompanyInvestmentCategories?.(company, taxonomy) || [];
        for (const name of ceoNames) {
          const key = normalizePersonKey(name);
          if (!key) continue;
          const current = people.get(key) || createSeededPersonDraft(name, company);
          current.companyRelations.push({
            companyId: company.id || "",
            companyEntryId: company.id || "",
            companyName: company.title || "",
            role: "CEO",
            relationType: "current_role",
            sourceClaimPath: "companyIntroData.basicInfo.CEO"
          });
          current.sourceCompanies.push(company);
          addCompanySectionItems(current, company);
          for (const category of categories) {
            if (!category?.level1 || !category?.level2) continue;
            current.categories.set(`${category.level1}/${category.level2}`, { level1: category.level1, level2: category.level2 });
          }
          if (String(company.updatedAt || company.ingestedAt || "") > String(current.updatedAt || "")) {
            current.updatedAt = company.updatedAt || company.ingestedAt || "";
          }
          people.set(key, current);
        }
      }
      return Array.from(people.values())
        .map(personToEntry)
        .sort((a, b) => String(a.title || "").localeCompare(String(b.title || ""), "zh-Hans-CN"));
    }

    function createSeededPersonDraft(name, company = {}) {
      return {
        name,
        companyRelations: [],
        categories: new Map(),
        newsItems: [],
        opinionItems: [],
        sourceCompanies: [],
        updatedAt: company.updatedAt || company.ingestedAt || ""
      };
    }

    function addCompanySectionItems(person, company = {}) {
      const newsText = cleanAggregatedText(company.sections?.近期动态 || "");
      if (newsText) person.newsItems.push({ companyName: company.title || "", text: newsText });
      const opinionText = cleanAggregatedText(company.sections?.观点 || "");
      if (opinionText) person.opinionItems.push({ companyName: company.title || "", text: opinionText });
    }

    function personToEntry(person) {
      const companies = dedupeStrings(person.companyRelations.map((item) => item.companyName)).filter(Boolean);
      const categories = Array.from(person.categories.values());
      const categoryText = categories.length
        ? categories.map((item) => `${item.level1} / ${item.level2}`).join("；")
        : "未明确领域";
      const companyText = companies.join("、") || "关联公司";
      const summary = `${person.name}现任${companyText} CEO。`;
      const newsText = aggregateCompanySectionItems(person.newsItems, "暂无关联公司近期动态。");
      const opinionText = aggregateCompanySectionItems(person.opinionItems, "暂无关联公司观点。");
      const personId = `person_seeded_${stableSlug(person.name)}`;
      const { evidence, personFacts } = seededEvidence?.buildSeededEvidenceAndFacts?.(personId, person, { summary, newsText, opinionText }) || { evidence: [], personFacts: [] };
      return {
        id: personId,
        type: "人物",
        title: person.name,
        summary,
        companyIntro: "",
        status: "seeded",
        tags: ["人物", "CEO", "高管", "seeded"],
        updatedAt: person.updatedAt || "",
        personProfile: {
          dataStatus: "seeded",
          profileText: summary,
          currentTitle: "CEO",
          currentCompanies: companies,
          industryCategories: categories,
          companyRelations: person.companyRelations,
          sourceCoverage: {
            profile: "internal",
            workExperience: "internal",
            news: person.newsItems.length ? "internal" : "",
            opinions: person.opinionItems.length ? "internal" : ""
          },
          newsItems: person.newsItems,
          opinionItems: person.opinionItems
        },
        evidence,
        personFacts,
        sections: {
          人物简介: summary,
          工作经历: person.companyRelations.map((item) => `${item.companyName} · CEO · 当前任职`).join("\n"),
          关联公司: companyText,
          行业分类: categoryText,
          相关新闻: newsText,
          发表观点: opinionText
        }
      };
    }

    function comparePersonPreference(left = {}, right = {}) {
      const statusRank = (entry) => entry.status === "seeded" ? 1 : 0;
      const dataRank = (entry) => entry.personProfile?.dataStatus === "verified" ? 0 : entry.personProfile?.dataStatus === "enriched" ? 1 : 2;
      const richnessRank = (entry) => {
        const categories = (Array.isArray(entry.personProfile?.industryCategories) ? entry.personProfile.industryCategories : [])
          .filter(isMeaningfulCategory)
          .length;
        const companies = getPersonCompanyNames(entry).length;
        return (categories ? 0 : 2) + (companies ? 0 : 1);
      };
      const leftRank = [richnessRank(left), statusRank(left), dataRank(left), String(right.updatedAt || "").localeCompare(String(left.updatedAt || ""))];
      const rightRank = [richnessRank(right), statusRank(right), dataRank(right), String(left.updatedAt || "").localeCompare(String(right.updatedAt || ""))];
      for (let index = 0; index < leftRank.length; index += 1) {
        if (leftRank[index] < rightRank[index]) return -1;
        if (leftRank[index] > rightRank[index]) return 1;
      }
      return 0;
    }

    function dedupePersonEntries(entries = []) {
      const result = [];
      for (const entry of entries) {
        const index = result.findIndex((current) => personEntriesOverlap(current, entry));
        if (index < 0) {
          result.push(entry);
        } else if (comparePersonPreference(entry, result[index]) < 0) {
          result[index] = entry;
        }
      }
      return result;
    }

    return {
      buildSeededPersonEntries,
      dedupePersonEntries,
      extractCeoNames,
      isUsablePersonName,
      splitPersonNames,
      withSeededPersonEntries
    };
  }

  function extractCeoNames(company = {}) {
    const raw = company.companyIntroData?.basicInfo?.CEO
      || company.companyIntroData?.basicInfo?.["CEO"]
      || company.companyIntroData?.basicInfo?.fields?.CEO
      || "";
    const extractedNames = extractNamesFromCeoText(raw);
    if (extractedNames.length) return extractedNames;
    const directNames = splitPersonNames(raw);
    if (directNames.length) return directNames;
    return splitPersonNames(extractNameFromCeoSection(company.sections?.CEO || ""));
  }

  function isUsCompanyEntry(entry = {}) {
    const tags = Array.isArray(entry.tags) ? entry.tags : [];
    const sourceIds = Array.isArray(entry.sourceIds) ? entry.sourceIds : [];
    const markerParts = [
      entry.origin,
      entry.jobOrigin,
      entry.channel,
      entry.sourceType,
      entry.uploader,
      entry.usCompanyRadar?.source,
      entry.usCompanyRadar?.candidateId,
      entry.__usCompanyEntryLike ? "US" : "",
      ...tags,
      ...sourceIds
    ].map((value) => String(value || "").trim()).filter(Boolean);
    return markerParts.includes("US")
      || markerParts.some((value) => value.includes("us_company_radar"))
      || markerParts.some((value) => value.includes("US雷达"))
      || markerParts.some((value) => value.includes("US公司雷达"));
  }

  function extractNamesFromCeoText(value) {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    if (!text || isMissingInfoText(text)) return [];
    const patterns = [
      /^([\u4e00-\u9fa5]{2,4})(?:，|,|\s|博士|先生|女士|担任|现任|是|为)/,
      /(?:CEO|首席执行官)(?:为|是|：|:)?\s*([A-Za-z][A-Za-z\s.'-]{1,40}|[\u4e00-\u9fa5]{2,4})/,
      /(?:创始人兼CEO|创始人兼首席执行官|联合创始人兼CEO|联合创始人兼首席执行官)([\u4e00-\u9fa5]{2,4})/,
      /([\u4e00-\u9fa5]{2,4})(?:是|为|担任|现任|，|,).{0,28}(?:CEO|首席执行官|创始人|董事长|总经理)/
    ];
    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (!match?.[1]) continue;
      const name = cleanPersonName(match[1]);
      if (isUsablePersonName(name)) return [name];
    }
    return [];
  }

  function extractNameFromCeoSection(value) {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    if (!text || text.length > 160) return "";
    const patterns = [
      /(?:CEO|首席执行官|创始人兼CEO|创始人兼 CEO)(?:为|是|：|:)?\s*([\u4e00-\u9fa5A-Za-z][\u4e00-\u9fa5A-Za-z\s·.\-]{1,40})/,
      /^([\u4e00-\u9fa5A-Za-z][\u4e00-\u9fa5A-Za-z\s·.\-]{1,30})(?:，|,|\s)+(?:现任|担任|为|是).*(?:CEO|首席执行官)/
    ];
    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (match?.[1]) return match[1];
    }
    return text.length <= 24 ? text : "";
  }

  function splitPersonNames(value) {
    return String(value || "")
      .replace(/（.*?）|\(.*?\)/g, "")
      .replace(/联合创始人兼|创始人兼|首席执行官|CEO|担任|现任|公司|先生|女士/g, " ")
      .split(/[,，、/；;和与&]|以及|及|、/)
      .map(cleanPersonName)
      .filter(isUsablePersonName);
  }

  function personEntriesOverlap(left = {}, right = {}) {
    if (normalizePersonKey(left.title) !== normalizePersonKey(right.title)) return false;
    if (left.id && right.id && left.id === right.id) return true;
    const leftCompanies = new Set(getPersonCompanyNames(left).map(normalizePersonKey).filter(Boolean));
    const rightCompanies = new Set(getPersonCompanyNames(right).map(normalizePersonKey).filter(Boolean));
    if (!leftCompanies.size || !rightCompanies.size) {
      return personTextMentionsCompany(left, rightCompanies) || personTextMentionsCompany(right, leftCompanies);
    }
    return Array.from(leftCompanies).some((company) => rightCompanies.has(company));
  }

  function personTextMentionsCompany(entry = {}, companyKeys = new Set()) {
    if (!companyKeys.size) return false;
    const text = normalizePersonKey([
      entry.summary,
      entry.personProfile?.profileText,
      Object.values(entry.sections || {}).join(" ")
    ].join(" "));
    return Array.from(companyKeys).some((company) => company && text.includes(company));
  }

  function getPersonCompanyNames(entry = {}) {
    return dedupeStrings([
      ...(entry.personProfile?.currentCompanies || []),
      ...(entry.personProfile?.companyRelations || []).flatMap((relation) => [
        relation.companyName,
        ...(relation.companyNames || []),
        ...(relation.companyNameOptions || [])
      ]),
      entry.sections?.关联公司 || ""
    ].flatMap(splitCompanyNames));
  }

  function splitCompanyNames(value) {
    if (Array.isArray(value)) return value.flatMap(splitCompanyNames);
    return String(value || "").split(/[、;,，；]/).map((item) => item.trim()).filter(Boolean);
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPersonDirectorySeededPersonModel = api;
})(typeof window !== "undefined" ? window : globalThis);
