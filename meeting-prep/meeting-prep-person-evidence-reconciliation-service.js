"use strict";

const { Result } = require("../shared/result.js");
const {
  buildResourceCoverage
} = require("./meeting-prep-resource-collector-service.js");
const {
  classifyPersonSourceAuthority,
  hasAuthoritativePersonSources
} = require("../person/research/person-source-authority-service.js");

function createMeetingPrepPersonEvidenceReconciliationService({
  personEvidenceService
} = {}) {
  function isEnabled() {
    return Boolean(personEvidenceService?.isEnabled?.());
  }

  async function reconcile(context = {}, deepResearch = {}) {
    const current = context.resourceBundle || emptyBundle();
    const discoveredPages = normalizePersonEvidenceCandidateSources([
      ...(current.resources || []),
      ...(deepResearch.sources || [])
    ]);
    const alternativeEvidence = buildAlternativePersonEvidence(
      context.request,
      current.personEvidence,
      discoveredPages
    );
    const withDeepResearchEvidence = alternativeEvidence.resources.length
      ? mergeResourceBundle(current, alternativeEvidence, context.request)
      : current;
    const people = withDeepResearchEvidence.personEvidence?.people || [];
    if (!isEnabled() || !discoveredPages.length || !needsReconciliation(
      people,
      context.request?.attendeeNames
    )) {
      return Result.ok({ value: withDeepResearchEvidence });
    }
    const result = await personEvidenceService.collect({
      request: context.request,
      signal: context.signal,
      seedPeople: people,
      discoveredPages
    });
    if (!result?.ok) {
      if (alternativeEvidence.resources.length || hasRequestedPersonAuthority(
        withDeepResearchEvidence.personEvidence,
        context.request?.attendeeNames
      )) {
        return Result.ok({
          value: attachReconciliationWarning(
            withDeepResearchEvidence,
            result?.error || "ODR 人物证据回流检索失败"
          )
        });
      }
      return Result.fail(result?.error || "ODR 人物证据回流检索失败");
    }
    return Result.ok({
      value: mergeResourceBundle(withDeepResearchEvidence, result.value, context.request)
    });
  }

  return { isEnabled, reconcile };
}

function needsReconciliation(people = [], requestedNames = []) {
  const requested = unique(requestedNames);
  if (!people.length) return true;
  if (requested.length && !hasRequestedPersonAuthority({ people }, requested)) return true;
  return people.some((person) => !(person.authoritySourceIds || []).length);
}

function normalizePersonEvidenceCandidateSources(sources = []) {
  return (Array.isArray(sources) ? sources : []).map((source, index) => ({
    id: clean(source?.id) || `meeting:deep-research:${index + 1}:${clean(source?.url)}`,
    url: clean(source?.url),
    title: clean(source?.title),
    publisher: clean(source?.publisher || source?.sourceName),
    publishedAt: clean(source?.publishedAt),
    retrievedAt: clean(source?.retrievedAt),
    sourceType: clean(source?.sourceType) || "open_deep_research",
    excerpt: clean(source?.excerpt || source?.summary || source?.snippet).slice(0, 1600),
    authority: source?.authority || classifyPersonSourceAuthority(source)
  })).filter((source) => source.url || source.title || source.excerpt);
}

function buildAlternativePersonEvidence(request = {}, current = {}, discoveredPages = []) {
  const requestedPeople = unique(request.attendeeNames);
  const candidates = mergeCandidatePeople(current.people, requestedPeople);
  const resources = [];
  const people = candidates.map((person) => {
    const names = unique([person.name, ...(person.aliases || [])]);
    const matched = discoveredPages.filter((source) => (
      isPublicPersonEvidenceSource(source)
      && sourceMatchesPerson(source, names)
    ));
    resources.push(...matched);
    const authoritative = matched.filter((source) => hasAuthoritativePersonSources([source]));
    return {
      ...person,
      sourceIds: unique([...(person.sourceIds || []), ...matched.map((source) => source.id)]),
      authoritySourceIds: unique([
        ...(person.authoritySourceIds || []),
        ...authoritative.map((source) => source.id)
      ]),
      status: authoritative.length
        ? "authority_evidence_found"
        : matched.length ? "public_evidence_found" : person.status || "public_evidence_insufficient"
    };
  }).filter((person) => (person.sourceIds || []).length);
  const matchedResources = dedupeByUrl(resources);
  return {
    attempted: false,
    evidencePaths: unique(matchedResources.map((source) => source.sourceType)),
    requestedPeople,
    people,
    rounds: [],
    resources: matchedResources,
    claims: []
  };
}

function isPublicPersonEvidenceSource(source = {}) {
  return source.sourceType !== "user_document"
    && !String(source.url || "").startsWith("feishu-file:");
}

function mergeCandidatePeople(people = [], requestedNames = []) {
  const byName = new Map();
  for (const person of [
    ...(Array.isArray(people) ? people : []),
    ...requestedNames.map((name) => ({ name }))
  ]) {
    const key = clean(person?.name).toLowerCase();
    if (!key) continue;
    const current = byName.get(key) || { name: clean(person.name) };
    byName.set(key, {
      ...current,
      ...person,
      aliases: unique([...(current.aliases || []), ...(person.aliases || [])])
    });
  }
  return [...byName.values()];
}

function sourceMatchesPerson(source = {}, names = []) {
  const haystack = clean([
    source.title,
    source.publisher,
    source.excerpt
  ].join(" ")).toLowerCase();
  return names.some((name) => {
    const needle = clean(name).toLowerCase();
    return needle.length >= 2 && haystack.includes(needle);
  });
}

function mergeResourceBundle(current, addition, request) {
  const resources = dedupeByUrl([
    ...(addition.resources || []),
    ...(current.resources || [])
  ]);
  const personEvidence = mergePersonEvidence(current.personEvidence, addition);
  return {
    ...current,
    queries: dedupeQueries([
      ...(current.queries || []),
      ...(addition.rounds || []).flatMap((round) => round.queries || [])
    ]),
    resources,
    sources: resources.map(resourceToSource),
    claims: [...(current.claims || []), ...(addition.claims || [])],
    coverage: buildResourceCoverage(request, resources, personEvidence.people),
    personEvidence
  };
}

function mergePersonEvidence(current = {}, addition = {}) {
  const people = new Map();
  for (const person of [...(current.people || []), ...(addition.people || [])]) {
    const key = clean(person.name).toLowerCase();
    if (!key) continue;
    const existing = people.get(key) || { name: person.name };
    const authoritySourceIds = unique([
      ...(existing.authoritySourceIds || []),
      ...(person.authoritySourceIds || [])
    ]);
    const sourceIds = unique([...(existing.sourceIds || []), ...(person.sourceIds || [])]);
    people.set(key, {
      ...existing,
      ...person,
      aliases: unique([...(existing.aliases || []), ...(person.aliases || [])]),
      institutions: unique([...(existing.institutions || []), ...(person.institutions || [])]),
      identifiers: unique([...(existing.identifiers || []), ...(person.identifiers || [])]),
      sourceIds,
      authoritySourceIds,
      status: authoritySourceIds.length
        ? "authority_evidence_found"
        : sourceIds.length ? "public_evidence_found" : "public_evidence_insufficient"
    });
  }
  return {
    ...current,
    attempted: Boolean(current.attempted || addition.attempted),
    planningDegraded: Boolean(current.planningDegraded && addition.planningDegraded),
    evidencePaths: unique([
      ...(current.evidencePaths || []),
      ...(addition.evidencePaths || [])
    ]),
    people: [...people.values()],
    rounds: [
      ...(current.rounds || []),
      ...(addition.rounds || []).map((round) => ({
        ...round,
        stage: `odr_reconciliation:${round.stage}`
      }))
    ],
    collectedAt: addition.collectedAt || current.collectedAt || ""
  };
}

function hasRequestedPersonAuthority(personEvidence = {}, requestedNames = []) {
  const requested = unique(requestedNames);
  if (!requested.length) return false;
  const people = Array.isArray(personEvidence.people) ? personEvidence.people : [];
  return requested.every((name) => people.some((person) => (
    personMatchesRequestedName(person, name)
    && (person.authoritySourceIds || []).length
  )));
}

function personMatchesRequestedName(person = {}, requestedName = "") {
  const target = clean(requestedName).toLowerCase();
  return unique([person.name, ...(person.aliases || [])])
    .some((name) => name.toLowerCase() === target);
}

function attachReconciliationWarning(bundle = {}, error = "") {
  return {
    ...bundle,
    personEvidence: {
      ...bundle.personEvidence,
      warning: clean(error),
      reconciliationDegraded: true
    }
  };
}

function resourceToSource(resource) {
  const { excerpt, ...source } = resource;
  return source;
}

function dedupeByUrl(resources = []) {
  const byUrl = new Map();
  for (const resource of resources) {
    if (resource?.url && !byUrl.has(resource.url)) byUrl.set(resource.url, resource);
  }
  return [...byUrl.values()];
}

function dedupeQueries(queries = []) {
  return [...new Map(queries.filter((item) => item?.query)
    .map((item) => [clean(item.query).toLowerCase(), item])).values()];
}

function emptyBundle() {
  return {
    queries: [],
    resources: [],
    sources: [],
    claims: [],
    coverage: { seeds: [], coveredSeeds: [], uncoveredSeeds: [] },
    personEvidence: { attempted: false, people: [], rounds: [] }
  };
}

function unique(values = []) {
  return [...new Set(values.map(clean).filter(Boolean))];
}

function clean(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  buildAlternativePersonEvidence,
  createMeetingPrepPersonEvidenceReconciliationService,
  hasRequestedPersonAuthority,
  mergePersonEvidence,
  normalizePersonEvidenceCandidateSources
};
