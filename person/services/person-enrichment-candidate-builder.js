"use strict";

function createPersonEnrichmentCandidateBuilder({
  factModel,
  now = () => new Date().toISOString(),
  id = stableId
} = {}) {
  function buildUrlOnlyCandidate(entry = {}, payload = {}) {
    const url = String(payload.url || "").trim();
    const title = String(payload.title || url || "人物资料链接").trim();
    const sourceName = String(payload.sourceName || sourceNameFromUrl(url) || "人物资料链接").trim();
    const evidence = factModel.normalizeEvidence({
      id: id("evidence", [entry.id, url, title]),
      sourceType: payload.sourceType || "manual",
      sourceName,
      url,
      title,
      collector: "manual_url",
      usagePolicy: "link_only",
      excerpt: `人工添加人物资料链接：${url}`,
      reliability: "low"
    });
    const fact = factModel.buildFact({
      personId: entry.id,
      factType: "external_link",
      status: "accepted",
      confidence: 0.74,
      value: {
        label: title,
        title,
        url,
        sourceName
      },
      evidenceIds: [evidence.id]
    });
    return { evidence: [evidence], facts: [fact] };
  }

  function buildSearchCandidateSources(entry, options = {}) {
    const companies = entry.personProfile?.currentCompanies || [];
    const queries = buildPersonSearchQueries(entry).map((query) => ({
      query,
      sourceType: "media",
      sourceName: "搜索线索",
      title: query,
      collector: options.collector || "search",
      usagePolicy: "link_only",
      excerpt: `${entry.title} ${companies.join(" ")} 的候选检索：${query}`
    }));
    return {
      evidence: queries.map((item) => factModel.normalizeEvidence({
        id: id("evidence", [entry.id, item.query]),
        ...item,
        collectedAt: now(),
        reliability: "low"
      })),
      facts: []
    };
  }

  function buildResearchPlanCandidateSources(entry) {
    return buildSearchCandidateSources(entry, { collector: "person_research_plan" });
  }

  function buildPersonSearchQueries(entry = {}) {
    const name = entry.title || "";
    const companies = entry.personProfile?.currentCompanies || [];
    const primaryCompany = companies[0] || "";
    if (!primaryCompany) {
      return [
        `"${name}" 简介`,
        `"${name}" 履历`,
        `"${name}" 采访`,
        `"${name}" 演讲`,
        `"${name}" 教育经历`
      ].filter((query) => !query.includes('""'));
    }
    return [
      `"${name}" "${primaryCompany}" CEO`,
      `"${name}" "${primaryCompany}" 官网`,
      `"${name}" "${primaryCompany}" 采访`,
      `"${name}" "${primaryCompany}" 演讲`,
      `"${name}" "${primaryCompany}" 年报`,
      `"${name}" "${primaryCompany}" 招股书`
    ].filter((query) => !query.includes('""'));
  }

  function buildPersonResearchPlan(entry = {}) {
    const companies = entry.personProfile?.currentCompanies || [];
    return {
      subject: entry.title || "",
      companies,
      goals: ["核验当前身份", "补全工作经历", "补全教育经历", "聚合相关新闻", "聚合公开观点"],
      sourcePriority: ["official", "career_profile", "media", "academic", "regulatory"],
      queries: buildPersonSearchQueries(entry)
    };
  }

  return {
    buildPersonResearchPlan,
    buildPersonSearchQueries,
    buildResearchPlanCandidateSources,
    buildSearchCandidateSources,
    buildUrlOnlyCandidate
  };
}

function sourceNameFromUrl(url = "") {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function stableId(prefix, parts = []) {
  const text = parts.map((item) => String(item || "")).join("|");
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
  return `${prefix}_${Math.abs(hash).toString(36)}`;
}

module.exports = {
  createPersonEnrichmentCandidateBuilder,
  sourceNameFromUrl
};
