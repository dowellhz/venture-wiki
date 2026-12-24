"use strict";

const { Result } = require("../shared/result.js");

const MAX_RESOURCES = 24;
const MAX_EXCERPT_LENGTH = 2200;

function createMeetingPrepResourceCollectorService({
  searchProvider,
  personEvidenceService = null,
  now = () => new Date().toISOString()
} = {}) {
  function isEnabled() {
    return typeof searchProvider?.collect === "function";
  }

  async function collect(context = {}) {
    if (!isEnabled()) return Result.fail("会前研究资源搜索服务未启用");
    const request = context.request || {};
    const queries = buildMeetingPrepResourceQueries(request);
    if (!queries.length) return Result.ok({ value: emptyBundle() });
    try {
      let [result, personResult] = await Promise.all([
        searchProvider.collect({
          subject: resolveSearchSubject(request),
          queries,
          signal: context.signal
        }),
        collectPersonEvidence(personEvidenceService, context)
      ]);
      if (result?.ok === false) return Result.fail(result.error || "会前研究资源搜索失败");
      const generalResources = normalizeResources(result?.pages, now(), buildRelevanceSeeds(request));
      if (shouldExpandPersonEvidence(
        personResult,
        generalResources,
        personEvidenceService,
        request
      )) {
        personResult = await collectPersonEvidence(personEvidenceService, {
          ...context,
          discoveredPages: generalResources
        });
      }
      const personBundle = personResult?.ok
        ? { ...personResult.value, enabled: true }
        : failedPersonEvidence(request, personEvidenceService, personResult?.error);
      const resources = dedupeResources([
        ...(personBundle.resources || []),
        ...generalResources
      ]).slice(0, 40);
      const coverage = buildResourceCoverage(request, resources, personBundle.people);
      return Result.ok({
        value: {
          queries: dedupeQueries([...queries, ...(personBundle.rounds || []).flatMap((round) => round.queries || [])]),
          resources,
          sources: resources.map(resourceToSource),
          claims: personBundle.claims || [],
          coverage,
          personEvidence: omitResourcePayload(personBundle),
          collectedAt: now()
        }
      });
    } catch (error) {
      return Result.fail(error);
    }
  }

  return { collect, isEnabled };
}

async function collectPersonEvidence(service, context) {
  if (!service?.isEnabled?.()) return null;
  return service.collect(context);
}

function shouldExpandPersonEvidence(result, generalResources, service, request = {}) {
  return Boolean(
    service?.isEnabled?.()
    && result?.ok
    && !(result.value?.people || []).length
    && generalResources.length
    && !(request.supplementalMaterials || []).length
  );
}

function buildMeetingPrepResourceQueries(request = {}) {
  const company = clean(request.companyName);
  const people = unique(request.attendeeNames);
  const topics = unique(request.focusTopics);
  const facts = unique(request.knownFacts);
  const groups = [];
  groups.push(seedQueryGroup(company, [
    "公司 官网 产品 商业模式",
    "创始人 团队 融资",
    "company official product founder"
  ], "company"));
  for (const person of people.slice(0, 8)) {
    groups.push(seedQueryGroup(person, [
      "个人简介 履历 采访",
      "论文 GitHub 项目",
      "founder profile papers"
    ], personSection(person)));
  }
  for (const topic of topics.slice(0, 4)) {
    groups.push(seedQueryGroup(topic, [
      "官网 文档 GitHub",
      "论文 arxiv research",
      "商业化 市场 竞品"
    ], "topic"));
  }
  for (const fact of facts.slice(0, 3)) {
    groups.push([queryRecord(fact, "known-fact", 0)]);
  }
  const queries = interleaveQueryGroups(groups);
  if (company && (people.length || topics.length)) {
    queries.push(queryRecord(
      [company, people[0], topics[0]].filter(Boolean).join(" "),
      "relationship",
      queries.length
    ));
  }
  return dedupeQueries(queries).slice(0, 18);
}

function seedQueryGroup(seed, suffixes, domain) {
  if (!seed) return [];
  return suffixes.map((suffix, index) => queryRecord(`${seed} ${suffix}`, domain, index));
}

function interleaveQueryGroups(groups = []) {
  const active = groups.filter((group) => group.length);
  const result = [];
  const maxLength = Math.max(0, ...active.map((group) => group.length));
  for (let index = 0; index < maxLength; index += 1) {
    for (const group of active) {
      if (group[index]) result.push({ ...group[index], key: `${group[index].key}-${result.length + 1}` });
    }
  }
  return result;
}

function queryRecord(query, domain, index) {
  return {
    key: `resource-${domain}-${index + 1}`,
    section: domain,
    query: clean(query)
  };
}

function personSection(name) {
  return `leadership:${clean(name)}`;
}

function normalizeResources(pages, retrievedAt, relevanceSeeds = []) {
  const byUrl = new Map();
  for (const page of Array.isArray(pages) ? pages : []) {
    const url = clean(page?.url);
    if (!url || byUrl.has(url)) continue;
    const excerpt = buildExcerpt(page);
    if (relevanceSeeds.length && relevanceScore(page, excerpt, relevanceSeeds) < 2) continue;
    byUrl.set(url, {
      id: `meeting:resource:${byUrl.size + 1}:${url}`,
      url,
      title: clean(page.title),
      publisher: clean(page.sourceName || page.publisher),
      publishedAt: clean(page.publishedAt),
      retrievedAt,
      sourceType: "meeting_prep_discovery",
      excerpt
    });
    if (byUrl.size >= MAX_RESOURCES) break;
  }
  return [...byUrl.values()];
}

function buildRelevanceSeeds(request = {}) {
  return unique([
    request.companyName,
    ...(request.attendeeNames || []),
    ...(request.focusTopics || [])
  ]).flatMap(expandSeed).filter((seed) => seed.length >= 2);
}

function buildResourceCoverage(request = {}, resources = [], discoveredPeople = []) {
  const seeds = unique([
    ...(request.attendeeNames || []),
    ...(request.focusTopics || []),
    ...(Array.isArray(discoveredPeople) ? discoveredPeople : [])
      .map((person) => person?.name || person?.personName || person)
  ]).filter((seed) => seed.length >= 2);
  const coveredSeeds = seeds.filter((seed) => {
    const expanded = expandSeed(seed);
    return resources.some((resource) => relevanceScore(resource, resource.excerpt, expanded) >= 2);
  });
  return {
    seeds,
    coveredSeeds,
    uncoveredSeeds: seeds.filter((seed) => !coveredSeeds.includes(seed))
  };
}

function expandSeed(value) {
  const normalized = clean(value).toLowerCase();
  if (!normalized) return [];
  const expanded = [normalized];
  if (/^xllm$/i.test(normalized)) expanded.push("llm", "大语言模型");
  return unique(expanded);
}

function relevanceScore(page = {}, excerpt = "", seeds = []) {
  const title = clean(page.title).toLowerCase();
  const url = clean(page.url).toLowerCase();
  const body = clean(excerpt).toLowerCase();
  return Math.max(...seeds.map((seed) => (
    (title.includes(seed) ? 4 : 0)
    + (url.includes(seed) ? 3 : 0)
    + (body.includes(seed) ? 2 : 0)
  )), 0);
}

function buildExcerpt(page = {}) {
  const text = page.rawText || page.rawMarkdown || page.searchSummary || page.searchSnippet || "";
  return clean(text).slice(0, MAX_EXCERPT_LENGTH);
}

function resourceToSource(resource) {
  const { excerpt, ...source } = resource;
  return source;
}

function resolveSearchSubject(request = {}) {
  return clean(
    request.companyName
    || request.attendeeNames?.[0]
    || request.focusTopics?.[0]
    || request.subjectName
  );
}

function emptyBundle() {
  return {
    queries: [],
    resources: [],
    sources: [],
    claims: [],
    coverage: { seeds: [], coveredSeeds: [], uncoveredSeeds: [] },
    personEvidence: {
      enabled: false,
      attempted: false,
      requestedPeople: [],
      people: [],
      rounds: []
    },
    collectedAt: ""
  };
}

function failedPersonEvidence(request, service, error = "") {
  return {
    enabled: Boolean(service?.isEnabled?.()),
    attempted: false,
    requestedPeople: unique(request.attendeeNames),
    people: [],
    rounds: [],
    resources: [],
    sources: [],
    claims: [],
    error: clean(error)
  };
}

function omitResourcePayload(bundle = {}) {
  const { resources, sources, claims, ...personEvidence } = bundle;
  return personEvidence;
}

function dedupeResources(resources = []) {
  return [...new Map(resources.filter((resource) => resource?.url)
    .map((resource) => [resource.url, resource])).values()];
}

function dedupeQueries(queries) {
  return [...new Map(queries.filter((item) => item.query).map((item) => [item.query, item])).values()];
}

function unique(values) {
  return [...new Set((Array.isArray(values) ? values : []).map(clean).filter(Boolean))];
}

function clean(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  buildResourceCoverage,
  buildRelevanceSeeds,
  buildMeetingPrepResourceQueries,
  createMeetingPrepResourceCollectorService,
  normalizeResources,
  relevanceScore
};
