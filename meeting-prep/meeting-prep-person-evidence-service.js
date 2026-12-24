"use strict";

const { Result } = require("../shared/result.js");
const {
  classifyPersonSourceAuthority,
  hasAuthoritativePersonSources
} = require("../person/research/person-source-authority-service.js");

const MAX_PEOPLE = 8;
const MAX_QUERIES_PER_ROUND = 12;
const MAX_RESOURCES = 32;
const MAX_EXCERPT_LENGTH = 2600;

function createMeetingPrepPersonEvidenceService({
  searchProvider,
  modelService = null,
  now = () => new Date().toISOString()
} = {}) {
  function isEnabled() {
    return typeof searchProvider?.collect === "function";
  }

  async function collect(context = {}) {
    if (!isEnabled()) return Result.fail("人物公开证据搜索服务未启用");
    const request = context.request || {};
    const initialPlan = await buildPlanSafely(modelService, {
      request,
      seedPeople: normalizePeople(context.seedPeople),
      discoveredPages: compactSeedPages(context.discoveredPages),
      supplementalMaterials: request.supplementalMaterials || []
    }, context);
    const people = normalizePeople(
      [...normalizePeople(context.seedPeople), ...initialPlan.people],
      request.attendeeNames
    );
    if (!people.length) return Result.ok({ value: emptyPersonEvidence() });

    try {
      const initialQueries = buildPersonEvidenceQueries(people, request.companyName, initialPlan.queries);
      const initialResult = await search(searchProvider, request, initialQueries, context.signal);
      const initialResources = normalizePersonResources(initialResult.pages, now());
      const expandedPlan = await buildPlanSafely(modelService, {
        request,
        seedPeople: people,
        currentPlan: initialPlan,
        discoveredPages: compactPages(initialResources),
        supplementalMaterials: request.supplementalMaterials || []
      }, context);
      const expandedPeople = normalizePeople(
        [...people, ...(expandedPlan.people || [])],
        request.attendeeNames
      );
      const followupQueries = expandedPlan.degraded ? [] : removeExecutedQueries(
        buildPersonEvidenceQueries(
          expandedPeople,
          request.companyName,
          expandedPlan.queries,
          { limit: MAX_QUERIES_PER_ROUND * 2 }
        ),
        initialQueries
      ).slice(0, MAX_QUERIES_PER_ROUND);
      const followupOutcome = followupQueries.length
        ? await searchFollowupSafely(searchProvider, request, followupQueries, context.signal)
        : { pages: [], error: "" };
      const resources = dedupeResources([
        ...initialResources,
        ...normalizePersonResources(followupOutcome.pages, now())
      ]).slice(0, MAX_RESOURCES);
      const evidence = buildPersonEvidence(expandedPeople, resources, {
        initialQueries,
        followupQueries,
        followupError: followupOutcome.error,
        planningDegraded: initialPlan.degraded || expandedPlan.degraded,
        now
      });
      return Result.ok({
        value: {
          ...evidence,
          resources,
          sources: resources.map(resourceToSource),
          claims: []
        }
      });
    } catch (error) {
      return Result.fail(error);
    }
  }

  return { collect, isEnabled };
}

async function searchFollowupSafely(searchProvider, request, queries, signal) {
  try {
    return {
      ...await search(searchProvider, request, queries, signal),
      error: ""
    };
  } catch (error) {
    if (signal?.aborted) throw error;
    return {
      pages: [],
      error: error?.message || String(error)
    };
  }
}

async function buildPlanSafely(modelService, input, context) {
  if (typeof modelService?.planPersonResearch !== "function") {
    return { people: [], queries: [], degraded: true };
  }
  try {
    const plan = await modelService.planPersonResearch(input, context);
    return {
      people: Array.isArray(plan?.people) ? plan.people : [],
      queries: Array.isArray(plan?.queries) ? plan.queries : [],
      degraded: false
    };
  } catch {
    return { people: [], queries: [], degraded: true };
  }
}

async function search(searchProvider, request, queries, signal) {
  if (!queries.length) return { pages: [] };
  const result = await searchProvider.collect({
    subject: request.companyName || request.attendeeNames?.[0] || request.subjectName || "人物研究",
    queries: queries.slice(0, MAX_QUERIES_PER_ROUND),
    signal
  });
  if (result?.ok === false) throw new Error(result.error || "人物公开证据搜索失败");
  return result || { pages: [] };
}

function buildPersonEvidenceQueries(
  people = [],
  companyName = "",
  plannedQueries = [],
  { limit = MAX_QUERIES_PER_ROUND } = {}
) {
  const planned = (Array.isArray(plannedQueries) ? plannedQueries : []).map((item) => queryRecord(
    item.query || item,
    item.personName || "",
    item.intent || "model_planned"
  )).filter((item) => item.query);
  const groups = people.slice(0, MAX_PEOPLE).map((person) => {
    const names = unique([person.name, ...(person.aliases || [])]).slice(0, 4);
    const institutions = (person.institutions || []).slice(0, 3);
    const aliases = names.filter((name) => name !== person.name);
    const modelPlanned = planned.filter((item) => item.personName === person.name);
    return [
      ...(person.identifiers || []).slice(0, 3).map((identifier) => (
        queryRecord(`"${identifier}" "${person.name}"`, person.name, "exact_identifier")
      )),
      ...modelPlanned,
      ...(institutions.length ? [
        queryRecord(`"${person.name}" "${institutions[0]}" 官方主页`, person.name, "institution")
      ] : []),
      ...institutions.slice(1).map((institution) => (
        queryRecord(`"${person.name}" "${institution}"`, person.name, "institution")
      )),
      ...(aliases.length ? [
        queryRecord(
          `"${aliases[0]}"${institutions[0] ? ` "${institutions[0]}"` : " profile"}`,
          person.name,
          "alias_profile"
        )
      ] : []),
      ...(companyName ? [
        queryRecord(`"${person.name}" "${companyName}" 创始人 团队`, person.name, "company_relationship")
      ] : []),
      queryRecord(`"${person.name}" 个人主页 大学 研究院`, person.name, "official_profile"),
      queryRecord(`site:edu.cn "${person.name}"`, person.name, "official_site"),
      queryRecord(`site:ac.cn "${person.name}"`, person.name, "official_site"),
      queryRecord(`site:orcid.org "${aliases[0] || person.name}"`, person.name, "academic_registry"),
      queryRecord(
        `site:scholar.google.com/citations "${aliases[0] || person.name}"`,
        person.name,
        "scholar_identifier"
      ),
      queryRecord(`site:openalex.org "${aliases[0] || person.name}"`, person.name, "academic_registry"),
      queryRecord(
        `site:semanticscholar.org "${aliases[0] || person.name}"`,
        person.name,
        "academic_registry"
      ),
      queryRecord(`"${aliases[0] || person.name}" 论文 DOI`, person.name, "academic"),
      queryRecord(`"${aliases[0] || person.name}" 专利 inventor patent`, person.name, "patent")
    ];
  });
  return interleave(groups)
    .concat(planned.filter((item) => !item.personName))
    .filter((item) => item.query)
    .filter(uniqueQuery)
    .slice(0, limit);
}

function buildPersonEvidence(people, resources, options) {
  const personRows = people.map((person) => {
    const names = unique([person.name, ...(person.aliases || [])]);
    const matched = resources.filter((resource) => resourceMatchesNames(resource, names));
    const authoritative = matched.filter((source) => hasAuthoritativePersonSources([source]));
    return {
      name: person.name,
      aliases: person.aliases || [],
      institutions: person.institutions || [],
      identifiers: person.identifiers || [],
      sourceIds: matched.map((source) => source.id),
      authoritySourceIds: authoritative.map((source) => source.id),
      status: authoritative.length
        ? "authority_evidence_found"
        : matched.length ? "public_evidence_found" : "public_evidence_insufficient"
    };
  });
  return {
    attempted: true,
    planningDegraded: Boolean(options.planningDegraded),
    people: personRows,
    rounds: [
      { stage: "initial", queries: options.initialQueries, resourceCount: resources.length },
      {
        stage: "entity_expansion",
        queries: options.followupQueries,
        resourceCount: resources.length,
        ...(options.followupError ? {
          status: "degraded",
          error: options.followupError
        } : {})
      }
    ],
    ...(options.followupError ? { warning: options.followupError } : {}),
    collectedAt: options.now()
  };
}

function normalizePeople(values = [], requestedNames = []) {
  const rows = [
    ...(Array.isArray(requestedNames) ? requestedNames : []).map((name) => ({ name })),
    ...(Array.isArray(values) ? values : [])
  ].map((person) => ({
    name: clean(person?.name || person?.personName),
    aliases: unique(person?.aliases),
    institutions: unique(person?.institutions),
    identifiers: unique([
      ...(person?.identifiers || []),
      ...(person?.paperTitles || []),
      ...(person?.patentNumbers || []),
      ...(person?.dois || [])
    ])
  })).filter((person) => person.name);
  const byName = new Map();
  for (const row of rows) {
    const current = byName.get(row.name) || { name: row.name, aliases: [], institutions: [], identifiers: [] };
    byName.set(row.name, {
      name: row.name,
      aliases: unique([...current.aliases, ...row.aliases]),
      institutions: unique([...current.institutions, ...row.institutions]),
      identifiers: unique([...current.identifiers, ...row.identifiers])
    });
  }
  return [...byName.values()].slice(0, MAX_PEOPLE);
}

function normalizePersonResources(pages = [], retrievedAt = "") {
  return (Array.isArray(pages) ? pages : []).map((page, index) => {
    const url = clean(page?.url);
    if (!url) return null;
    const resource = {
      id: `meeting:person:${index + 1}:${url}`,
      url,
      title: clean(page.title),
      publisher: clean(page.sourceName || page.publisher),
      publishedAt: clean(page.publishedAt),
      retrievedAt,
      sourceType: "person_evidence",
      excerpt: clean(
        page.rawText || page.rawMarkdown || page.searchSummary || page.searchSnippet
      ).slice(0, MAX_EXCERPT_LENGTH)
    };
    resource.authority = classifyPersonSourceAuthority(resource);
    return resource;
  }).filter(Boolean);
}

function compactPages(resources = []) {
  return resources.slice(0, 20).map((resource) => ({
    title: resource.title,
    url: resource.url,
    publisher: resource.publisher,
    authority: resource.authority,
    excerpt: resource.excerpt.slice(0, 1200)
  }));
}

function compactSeedPages(pages = []) {
  return (Array.isArray(pages) ? pages : []).slice(0, 20).map((page) => ({
    title: clean(page?.title),
    url: clean(page?.url),
    publisher: clean(page?.publisher || page?.sourceName),
    authority: page?.authority || null,
    excerpt: clean(
      page?.excerpt || page?.rawText || page?.searchSummary || page?.searchSnippet
    ).slice(0, 1200)
  })).filter((page) => page.url || page.title || page.excerpt);
}

function resourceMatchesNames(resource, names) {
  const text = clean(`${resource.title}\n${resource.publisher}\n${resource.excerpt}`).toLowerCase();
  return names.some((name) => name && text.includes(clean(name).toLowerCase()));
}

function resourceToSource(resource) {
  const { excerpt, ...source } = resource;
  return source;
}

function removeExecutedQueries(queries, executed) {
  const keys = new Set(executed.map((item) => clean(item.query).toLowerCase()));
  return queries.filter((item) => !keys.has(clean(item.query).toLowerCase()));
}

function queryRecord(query, personName, intent) {
  const value = clean(query);
  const subject = clean(personName);
  return {
    key: `person-${intent}-${value}`,
    section: `leadership:${subject || "candidate"}`,
    query: value,
    personName: subject,
    searchSubject: subject,
    intent
  };
}

function interleave(groups = []) {
  const rows = [];
  const width = Math.max(0, ...groups.map((group) => group.length));
  for (let index = 0; index < width; index += 1) {
    for (const group of groups) if (group[index]) rows.push(group[index]);
  }
  return rows;
}

function uniqueQuery(item, index, values) {
  const key = clean(item.query).toLowerCase();
  return values.findIndex((candidate) => clean(candidate.query).toLowerCase() === key) === index;
}

function dedupeResources(resources = []) {
  return [...new Map(resources.map((resource) => [resource.url, resource])).values()];
}

function emptyPersonEvidence() {
  return {
    attempted: false,
    planningDegraded: false,
    people: [],
    rounds: [],
    resources: [],
    sources: [],
    claims: [],
    collectedAt: ""
  };
}

function unique(values = []) {
  return [...new Set((Array.isArray(values) ? values : [values]).map(clean).filter(Boolean))];
}

function clean(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  buildPersonEvidenceQueries,
  createMeetingPrepPersonEvidenceService,
  normalizePeople,
  normalizePersonResources
};
