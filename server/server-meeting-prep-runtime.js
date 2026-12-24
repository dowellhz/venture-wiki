"use strict";

const { createMeetingPrepKnowledgeSource } = require("../meeting-prep/meeting-prep-knowledge-source.js");
const { createMeetingPrepDeepResearchService } = require("../meeting-prep/meeting-prep-deep-research-service.js");
const {
  createMeetingPrepPersonEvidenceService
} = require("../meeting-prep/meeting-prep-person-evidence-service.js");
const {
  createMeetingPrepPersonEvidenceReconciliationService
} = require("../meeting-prep/meeting-prep-person-evidence-reconciliation-service.js");
const { createMeetingPrepResourceCollectorService } = require("../meeting-prep/meeting-prep-resource-collector-service.js");
const { createMeetingPrepService } = require("../meeting-prep/meeting-prep-service.js");

function createServerMeetingPrepService({
  postgresWikiStore,
  repository,
  crawlerService,
  openDeepResearchClient,
  modelService,
  auditService,
  logger = null,
  now
} = {}) {
  if (!repository) return null;
  const knowledgeSource = createMeetingPrepKnowledgeSource({
    logger,
    readers: createKnowledgeReaders(postgresWikiStore)
  });
  const searchProvider = createMeetingPrepResourceSearchProvider(crawlerService);
  const personEvidenceService = createMeetingPrepPersonEvidenceService({
    searchProvider,
    modelService,
    now
  });
  return createMeetingPrepService({
    knowledgeSource,
    repository,
    researchProviders: createResearchProviders(crawlerService),
    resourceCollector: createMeetingPrepResourceCollectorService({
      searchProvider,
      personEvidenceService,
      now
    }),
    personEvidenceReconciler: createMeetingPrepPersonEvidenceReconciliationService({
      personEvidenceService
    }),
    deepResearchService: createMeetingPrepDeepResearchService({ openDeepResearchClient, now }),
    synthesizer: modelService,
    auditService,
    logger,
    now
  });
}

function createMeetingPrepResourceSearchProvider(crawlerService) {
  if (!crawlerService?.fetchConfiguredSearchInfo) return null;
  return {
    collect: ({ subject, queries, signal }) => crawlerService.fetchConfiguredSearchInfo(subject, queries, {
      includeStartupSites: !isPersonEvidenceQueryPlan(queries),
      maxConcurrentQueries: 2,
      maxSearchPages: 1,
      queryLimit: queries.length,
      minParsedTextLength: 160,
      signal
    })
  };
}

function isPersonEvidenceQueryPlan(queries = []) {
  return Boolean(queries.length) && queries.every((item) => (
    String(item?.personName || "").trim()
    || /^leadership:/.test(String(item?.section || ""))
  ));
}

function createKnowledgeReaders(store) {
  return {
    company: async (request) => {
      if (request.companyId && store.readEntryById) {
        const entry = await store.readEntryById(request.companyId);
        if (entry?.type === "公司") return entry;
      }
      if (!request.companyName) {
        return {
          id: "",
          title: "",
          type: "公司",
          summary: "用户未提供公司名称；以下研究以人物、主题和已知线索为基础。",
          dataStatus: "unresolved-company"
        };
      }
      const matches = store.searchEntriesByText
        ? await store.searchEntriesByText(request.companyName, { limit: 10 })
        : [];
      return findExactCompany(matches, request.companyName) || {
        id: "",
        title: request.companyName,
        type: "公司",
        dataStatus: "external-research-only"
      };
    },
    leadership: async ({ company, request }) => {
      const byCompany = company.title && store.readPersonStatusEntries
        ? await store.readPersonStatusEntries({ companyNames: [company.title], limit: 30 })
        : [];
      const byName = await Promise.all((request.attendeeNames || []).map(async (name) => (
        store.searchEntriesByText ? store.searchEntriesByText(name, { limit: 5 }) : []
      )));
      return dedupeEntries([...byCompany, ...byName.flat().filter((item) => item.type === "人物")]);
    },
    industry: async ({ company, request }) => {
      const query = [...(request.focusTopics || []), company.investmentField || "", company.industry || ""]
        .filter(Boolean).join(" ");
      if (!query || !store.searchEntriesByText) return null;
      const entries = await store.searchEntriesByText(query, { limit: 10 });
      return entries.filter((item) => item.type === "行业" && item.contentType !== "paper_analysis");
    },
    papers: async ({ company, request }) => {
      if (!store.searchEntriesByText) return [];
      const query = [company.title, ...(request.attendeeNames || []), ...(request.focusTopics || [])]
        .filter(Boolean).join(" ");
      const entries = await store.searchEntriesByText(query, { limit: 20 });
      return entries.filter((item) => item.type === "行业" && (
        item.contentType === "paper_analysis"
        || item.researchTemplate === "paper_analysis"
        || item.researchPlan?.template === "paper_analysis"
      ));
    },
    recentDevelopments: async () => []
  };
}

function createResearchProviders(crawlerService) {
  return Object.fromEntries(["company", "leadership", "industry", "papers", "recentDevelopments"]
    .map((domain) => [domain, {
      research: async (context) => researchDomain(domain, context, crawlerService)
    }]));
}

async function researchDomain(domain, context, crawlerService) {
  if (!crawlerService?.fetchConfiguredSearchInfo) {
    return { ok: false, error: "公开研究搜索服务未启用" };
  }
  const companyName = context.request.companyName || context.internalKnowledge.company?.title || "";
  const searchSubject = companyName
    || context.request.attendeeNames?.[0]
    || context.request.focusTopics?.[0]
    || context.request.subjectName;
  const queries = buildDomainQueries(domain, companyName, context.request);
  const result = await crawlerService.fetchConfiguredSearchInfo(searchSubject, queries, {
    minParsedTextLength: 160,
    signal: context.signal
  });
  const pages = (result.pages || []).slice(0, 12);
  const sources = pages.map((page, index) => ({
    id: `meeting:${domain}:${index + 1}:${page.url || ""}`,
    url: page.url || "",
    title: page.title || "",
    publisher: page.sourceName || "",
    publishedAt: page.publishedAt || "",
    sourceType: domain
  })).filter((source) => source.url);
  const claims = pages.map((page) => ({
    text: page.searchSummary || page.searchSnippet || String(page.rawText || "").slice(0, 500),
    confidence: page.rawText ? 0.72 : 0.55,
    sourceUrls: [page.url],
    domain
  })).filter((claim) => claim.text);
  return shapeDomainResearch(domain, context.internalKnowledge[domain], pages, sources, claims);
}

function shapeDomainResearch(domain, internal, pages, sources, claims) {
  if (domain === "papers") {
    return pages.map((page) => ({
      title: page.title || "待核实论文",
      url: page.url || "",
      authors: [],
      sources: sources.filter((source) => source.url === page.url),
      claims: claims.filter((claim) => claim.sourceUrls?.includes(page.url))
    }));
  }
  if (domain === "recentDevelopments") {
    return pages.map((page) => ({
      title: page.title || "",
      summary: page.searchSummary || page.searchSnippet || "",
      url: page.url || "",
      publishedAt: page.publishedAt || "",
      sources: sources.filter((source) => source.url === page.url),
      claims: claims.filter((claim) => claim.sourceUrls?.includes(page.url))
    }));
  }
  if (domain === "leadership") {
    const people = Array.isArray(internal) && internal.length ? internal : [{ title: "待确认负责人" }];
    return people.map((person, index) => index ? person : { ...person, sources, claims });
  }
  return {
    ...(Array.isArray(internal) ? { internalEntries: internal } : internal || {}),
    researchSummary: pages.map((page) => page.searchSummary || page.searchSnippet || "").filter(Boolean).join("\n"),
    sources,
    claims
  };
}

function buildDomainQueries(domain, companyName, request) {
  const people = (request.attendeeNames || []).join(" ");
  const topics = (request.focusTopics || []).join(" ");
  const facts = (request.knownFacts || []).slice(0, 2).join(" ");
  const subject = [companyName, people, topics].filter(Boolean).join(" ");
  const atomic = buildAtomicSubjectQueries(domain, { ...request, companyName });
  const suffixes = {
    company: [`${facts} 创业公司 产品 客户 商业模式`, `${people} ${topics} 公司 创业 项目`],
    leadership: [`${people} 创始人 CEO 履历 采访`, `${people} 团队 技术背景`],
    industry: [`${topics} 行业 市场规模 竞争格局`, `${subject} 竞品 行业趋势`],
    papers: [`${companyName} ${people} 论文 paper research`, `${topics} 论文 arxiv`],
    recentDevelopments: [`${people} ${topics} 最新 产品 合作`, `${facts} 近一年 新闻 融资`]
  };
  const combined = (suffixes[domain] || []).map((suffix) => `${subject} ${suffix}`.replace(/\s+/g, " ").trim());
  return [...atomic, ...combined].map((query, index) => ({
    key: `${domain}-${index + 1}`,
    section: domain,
    query
  }));
}

function buildAtomicSubjectQueries(domain, request = {}) {
  const qualifiers = {
    company: "公司 产品 商业模式",
    leadership: "创始人 CEO 履历",
    industry: "行业 市场 竞争格局",
    papers: "论文 paper arxiv GitHub",
    recentDevelopments: "最新 动态 合作 融资"
  };
  const seeds = [
    request.companyName,
    ...(request.attendeeNames || []),
    ...(request.focusTopics || [])
  ];
  return [...new Set(seeds.map((seed) => String(seed || "").trim()).filter(Boolean))]
    .slice(0, 6)
    .map((seed) => `${seed} ${qualifiers[domain] || "公开资料"}`);
}

function findExactCompany(entries = [], name = "") {
  const target = normalize(name);
  return entries.find((entry) => entry.type === "公司" && [
    entry.title, ...(entry.aliases || []), ...(entry.companyAliases || [])
  ].some((value) => normalize(value) === target)) || null;
}

function dedupeEntries(entries = []) {
  return [...new Map(entries.filter(Boolean).map((entry) => [entry.id || entry.title, entry])).values()];
}

function normalize(value) {
  return String(value || "").normalize("NFKC").replace(/\s+/g, "").toLowerCase();
}

module.exports = {
  createServerMeetingPrepService,
  __private: {
    buildAtomicSubjectQueries,
    buildDomainQueries,
    createMeetingPrepResourceSearchProvider,
    isPersonEvidenceQueryPlan
  }
};
