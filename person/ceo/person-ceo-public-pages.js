function buildPersonCompanyQueries(context = {}, researchPlan = null) {
  return buildPersonQueryPlan(context, researchPlan).map((item) => item.query);
}

function buildPersonQueryPlan({ personName = "", personNames = [], companyName = "", companyAliases = [], role = "CEO" } = {}, researchPlan = null) {
  const names = Array.from(new Set([companyName, ...companyAliases].map((item) => String(item || "").trim()).filter(Boolean))).slice(0, 4);
  const personOnlyQueries = buildPersonOnlyQueryItems({ personName, personNames, role });
  const relaxedQueries = buildRelaxedPersonCompanyQueries({ personName, personNames, companyName, companyAliases, role });
  const companyQueryItems = relaxedQueries.map((query) => ({ query, intent: "company_context" }));
  if (researchPlan?.queries?.length) {
    const researchItems = researchPlan.queries.map((query) => ({ query, intent: inferQueryIntent(query) }));
    return dedupeQueryItems([
      ...personOnlyQueries.slice(0, 10),
      ...companyQueryItems.slice(0, 6),
      ...researchItems,
      ...personOnlyQueries.slice(10),
      ...companyQueryItems.slice(6)
    ]).slice(0, 24);
  }
  const suffixes = [role || "CEO", "创始人", "采访", "演讲", "教育经历"];
  const queries = [];
  for (const company of names) {
    for (const suffix of suffixes) queries.push(`"${personName}" "${company}" ${suffix}`.trim());
  }
  return dedupeQueryItems([...personOnlyQueries, ...companyQueryItems, ...queries.map((query) => ({ query, intent: "company_context" }))]).slice(0, 24);
}

function buildPersonOnlyQueryItems({ personName = "", personNames = [], role = "CEO" } = {}) {
  const people = Array.from(new Set([personName, ...(Array.isArray(personNames) ? personNames : [])].map((item) => String(item || "").trim()).filter(Boolean))).slice(0, 4);
  const profileSuffixes = ["简介", "履历", "个人主页", "bio", "profile", role || "CEO"].filter(Boolean);
  const educationSuffixes = ["教育经历", "毕业", "博士", "硕士", "education"];
  const mediaSuffixes = ["采访", "演讲", "观点", "访谈"];
  const items = [];
  for (const person of people) {
    for (const suffix of profileSuffixes) items.push({ query: `"${person}" ${suffix}`.trim(), intent: "person_profile" });
    for (const suffix of educationSuffixes) items.push({ query: `"${person}" ${suffix}`.trim(), intent: "person_academic" });
    for (const suffix of mediaSuffixes) items.push({ query: `"${person}" ${suffix}`.trim(), intent: "person_media" });
  }
  return dedupeQueryItems(items);
}

function buildRelaxedPersonCompanyQueries({ personName = "", personNames = [], companyName = "", companyAliases = [], role = "CEO" } = {}) {
  const names = Array.from(new Set([companyName, ...companyAliases].map((item) => String(item || "").trim()).filter(Boolean))).slice(0, 2);
  const people = Array.from(new Set([personName, ...(Array.isArray(personNames) ? personNames : [])].map((item) => String(item || "").trim()).filter(Boolean))).slice(0, 4);
  if (!people.length || !names.length) return [];
  const suffixes = Array.from(new Set([role || "CEO", "创始人", "简介", "履历"].filter(Boolean)));
  const queries = [];
  for (const company of names) {
    for (const person of people) {
      for (const suffix of suffixes) queries.push(`${person} ${company} ${suffix}`.trim());
    }
  }
  return queries;
}

function filterPersonCompanyPages(pages = [], { personName = "", personNames = [], companyAliases = [], minParsedTextLength = 20 } = {}) {
  const matched = (pages || [])
    .map((page) => {
      const match = pagePersonContextMatch(page, { personName, personNames, companyAliases, minParsedTextLength });
      return match.matches ? { ...page, personMatchStrength: match.companyMatched ? "person_and_company" : "person_only" } : null;
    })
    .filter(Boolean);
  const independent = matched.filter((page) => page.personMatchStrength === "person_only" || !["company_context"].includes(page.queryIntent));
  const companyMatched = matched.filter((page) => page.personMatchStrength === "person_and_company");
  const remaining = matched.filter((page) => !independent.includes(page) && !companyMatched.includes(page));
  return dedupePagesByIdentity([...independent.slice(0, 5), ...companyMatched.slice(0, 4), ...remaining, ...independent.slice(5), ...companyMatched.slice(4)]).slice(0, 10);
}

function pageMatchesPersonCompany(page = {}, options = {}) {
  return pagePersonContextMatch(page, options).matches;
}

function pagePersonContextMatch(page = {}, { personName = "", personNames = [], companyAliases = [], minParsedTextLength = 20 } = {}) {
  const text = pageText(page);
  if (text.length < Math.max(10, minParsedTextLength)) return { matches: false, personMatched: false, companyMatched: false };
  const names = Array.isArray(personNames) && personNames.length ? personNames : [personName];
  const personMatched = names.some((name) => name && text.includes(name));
  if (!personMatched) return { matches: false, personMatched: false, companyMatched: false };
  const companyMatched = (companyAliases || []).some((company) => {
    const name = String(company || "").trim();
    return name && text.includes(name);
  });
  return { matches: true, personMatched, companyMatched };
}

async function fetchPersonPublicInfo({ crawlerService = null, subject = "", queries = [], queryIntents = new Map(), context = {} } = {}) {
  if (!queries.length) return { pages: [], text: "" };
  let result = null;
  if (crawlerService?.fetchConfiguredSearchInfo) {
    result = await crawlerService.fetchConfiguredSearchInfo(subject, queries, { ...context, queryLimit: Math.min(12, queries.length) });
  } else if (crawlerService?.fetchCompanyInfoByQueries) {
    result = await crawlerService.fetchCompanyInfoByQueries(subject, queries, context);
  } else {
    result = { pages: [], text: "" };
  }
  return {
    ...(result || {}),
    pages: mergePages(Array.isArray(result?.pages) ? result.pages : []).map((page) => {
      const query = String(page?.query || "").trim();
      return { ...page, queryIntent: page?.queryIntent || queryIntents.get(query) || inferQueryIntent(query) };
    })
  };
}

function inferQueryIntent(query = "") {
  const text = String(query || "").toLowerCase();
  if (/教育|毕业|博士|硕士|本科|academic|education|school|university/.test(text)) return "person_academic";
  if (/采访|演讲|观点|访谈|media|interview|talk/.test(text)) return "person_media";
  if (/管理团队|官网|创始人|ceo|founder/.test(text) && /"[^"]+"\s+"[^"]+"/.test(text)) return "company_context";
  if (/简介|履历|个人主页|profile|bio|career/.test(text)) return "person_profile";
  return text.includes("\"") ? "person_profile" : "company_context";
}

function dedupeQueryItems(items = []) {
  const seen = new Set();
  const result = [];
  for (const item of items || []) {
    const query = String(item?.query || item || "").trim();
    if (!query) continue;
    const key = query.replace(/\s+/g, " ").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ query, intent: item?.intent || inferQueryIntent(query) });
  }
  return result;
}

function dedupePagesByIdentity(pages = []) {
  const seen = new Set();
  const result = [];
  for (const page of pages || []) {
    const key = String(page?.url || page?.title || "").trim().toLowerCase();
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    result.push(page);
  }
  return result;
}

function mergePages(pages = []) {
  const seen = new Set();
  const merged = [];
  for (const page of pages) {
    const key = String(page?.url || page?.title || "").trim().toLowerCase();
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    merged.push(page);
  }
  return merged;
}

function pageText(page = {}) {
  return [page.title, page.searchSummary, page.searchSnippet, page.rawText, page.rawMarkdown]
    .map((item) => String(item || "").trim())
    .filter(Boolean)
    .join("\n");
}

function sourceTypeFromPage(page = {}) {
  const url = String(page.url || "").toLowerCase();
  const text = `${url} ${page.title || ""} ${page.sourceName || ""}`.toLowerCase();
  if (/linkedin|crunchbase|people\/|team\/|leadership\/|个人主页|个人简历/.test(text)) return "career_profile";
  if (/\.edu(?:\.|\/)|university|college|school|arxiv|scholar|researchgate|orcid/.test(text)) return "academic";
  if (/sec\.gov|hkex|sse|szse|court|法院|监管|公告|年报|招股书/.test(text)) return "official";
  if (/twitter|x\.com|weibo|微博|zhihu|medium|substack/.test(text)) return "social";
  if (/36kr|cyzone|techcrunch|动点|创业邦|news|media|记者|采访/.test(text)) return "media";
  return "media";
}

function sourceNameFromUrl(url = "") {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function compactText(value = "", limit = 600) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > limit ? text.slice(0, limit) : text;
}

module.exports = {
  buildPersonCompanyQueries,
  buildPersonQueryPlan,
  buildRelaxedPersonCompanyQueries,
  compactText,
  fetchPersonPublicInfo,
  filterPersonCompanyPages,
  inferQueryIntent,
  pageMatchesPersonCompany,
  pageText,
  sourceNameFromUrl,
  sourceTypeFromPage
};
