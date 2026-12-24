"use strict";

const { Result } = require("../shared/result.js");
const { aggregateRelations } = require("./relation-aggregation-service.js");
const {
  getPredicateDefinition,
  isKnowledgeNode
} = require("./relation-predicate-registry.js");
const { buildLocalGraph } = require("./relation-graph-service.js");
const { deterministicId, normalizeKey } = require("./relation-model.js");
const { presentRelationEvidence } = require("./relation-evidence-access-policy.js");
const { deriveRelationPresentation } = require("./relation-presentation-policy.js");

const REPORT_CONCEPT_PREDICATES = Object.freeze({
  topic: "report_discusses_topic",
  technology: "report_mentions_technology",
  standard: "report_mentions_standard"
});
const ENTITY_RELATION_GROUPS = Object.freeze([
  "entity_fact",
  "related_content",
  "incoming_content"
]);

function createRelationQueryService({ repository, metrics = null } = {}) {
  async function getEntityRelations({
    refType,
    refId,
    includeInactive = false,
    includeEvidenceDetails = false,
    limit = 100,
    offset = 0,
    groupLimit = 20,
    groupOffsets = {}
  } = {}) {
    const type = String(refType || "").trim();
    const id = String(refId || "").trim();
    if (!type || !id) return Result.fail("refType and refId are required", { outgoing: [], incoming: [] });
    const pageLimit = boundedInteger(limit, 100, 1, 100);
    const pageOffset = boundedInteger(offset, 0, 0, 10_000);
    const safeGroupLimit = boundedInteger(groupLimit, 20, 1, 100);
    const [assertions, countedDirectTotal] = await Promise.all([
      repository.readEntityRelations({ refType: type, refId: id, includeInactive, limit: 2000 }),
      repository.countEntityRelationGroups
        ? repository.countEntityRelationGroups({ refType: type, refId: id, includeInactive })
        : null
    ]);
    const relations = aggregateRelations(assertions.filter((item) => (
      isKnowledgeNode(item.subject) && isKnowledgeNode(item.object)
    )));
    const directed = [];
    for (const relation of relations) {
      const definition = getPredicateDefinition(relation.predicate);
      const isOutgoing = relation.subject.refType === type && relation.subject.refId === id;
      const direction = isOutgoing ? "outgoing" : "incoming";
      directed.push({
        ...relation,
        ...deriveRelationPresentation(relation, definition, direction),
        direction,
        label: isOutgoing ? definition?.label || relation.predicate : definition?.inverseLabel || relation.predicate,
        target: isOutgoing ? relation.object : relation.subject
      });
    }
    const pageItems = directed.slice(pageOffset, pageOffset + pageLimit);
    const directTotal = countedDirectTotal !== null
      && countedDirectTotal !== undefined
      && Number.isFinite(Number(countedDirectTotal))
      ? Number(countedDirectTotal)
      : directed.length;
    const outgoing = [];
    const incoming = [];
    for (const rawItem of pageItems) {
      const item = presentRelationEvidence(rawItem, { includeEvidenceDetails });
      (item.direction === "outgoing" ? outgoing : incoming).push(item);
    }
    const groups = Object.fromEntries(ENTITY_RELATION_GROUPS.map((groupKey) => {
      const groupItems = directed.filter((item) => item.queryGroup === groupKey);
      const groupOffset = boundedInteger(groupOffsets?.[groupKey], 0, 0, 10_000);
      const visiblePage = groupItems
        .slice(groupOffset, groupOffset + safeGroupLimit)
        .map((item) => presentRelationEvidence(item, { includeEvidenceDetails }));
      return [groupKey, {
        items: visiblePage,
        total: groupItems.length,
        displayEligibleTotal: groupItems.filter((item) => item.displayEligible).length,
        page: {
          limit: safeGroupLimit,
          offset: groupOffset,
          returned: visiblePage.length,
          hasMore: groupOffset + visiblePage.length < groupItems.length
        }
      }];
    }));
    return Result.ok({
      entity: { refType: type, refId: id },
      outgoing,
      incoming,
      groups,
      revision: relationRevision(relations),
      total: directTotal,
      displayEligibleTotal: directed.filter((item) => item.displayEligible).length,
      page: {
        limit: pageLimit,
        offset: pageOffset,
        returned: pageItems.length,
        displayEligibleReturned: pageItems.filter((item) => item.displayEligible).length,
        directTotal,
        hasMore: pageOffset + pageItems.length < directTotal
      }
    });
  }

  async function getEntityGraph({
    refType,
    refId,
    nodeLimit = 50,
    edgeLimit = 100,
    depth = 1,
    includeEvidenceDetails = false
  } = {}) {
    const safeDepth = boundedInteger(depth, 1, 1, 2);
    const safeNodeLimit = boundedInteger(nodeLimit, 50, 1, 100);
    const safeEdgeLimit = boundedInteger(edgeLimit, 100, 1, 200);
    const relations = await getEntityRelations({
      refType,
      refId,
      limit: Math.min(100, safeEdgeLimit),
      includeEvidenceDetails
    });
    if (relations.ok === false) {
      return Result.fail(relations.error, { nodes: [], edges: [] });
    }
    if (safeDepth === 1) {
      return buildLocalGraph(relations, { nodeLimit: safeNodeLimit, edgeLimit: safeEdgeLimit });
    }
    const rootKey = `${String(refType || "").trim()}:${String(refId || "").trim()}`;
    const frontier = [...relations.outgoing, ...relations.incoming]
      .flatMap((item) => [item.subject, item.object])
      .filter((node) => node?.refType && node?.refId && `${node.refType}:${node.refId}` !== rootKey)
      .filter((node, index, values) => values.findIndex((item) => (
        item.refType === node.refType && item.refId === node.refId
      )) === index)
      .slice(0, Math.min(20, safeNodeLimit - 1));
    const expanded = await Promise.all(frontier.map((node) => getEntityRelations({
      refType: node.refType,
      refId: node.refId,
      limit: Math.min(100, safeEdgeLimit),
      includeEvidenceDetails
    })));
    const graph = buildLocalGraph({
      entity: relations.entity,
      outgoing: [
        ...relations.outgoing,
        ...expanded.flatMap((item) => item.ok === false ? [] : item.outgoing || [])
      ],
      incoming: [
        ...relations.incoming,
        ...expanded.flatMap((item) => item.ok === false ? [] : item.incoming || [])
      ]
    }, { nodeLimit: safeNodeLimit, edgeLimit: safeEdgeLimit });
    return { ...graph, depth: 2, expansionCount: frontier.length };
  }

  async function findReportEntriesByConcept({ nodeType, key, label, limit = 500 } = {}) {
    const displayType = String(nodeType || "").trim().toLowerCase();
    const predicate = REPORT_CONCEPT_PREDICATES[displayType];
    const normalizedKey = normalizeKey(key || label);
    if (!predicate || !normalizedKey) {
      return Result.fail("supported nodeType and key are required", { entryIds: [] });
    }
    const entryIds = await repository.readReportEntryIdsByConcept({
      displayType,
      normalizedKey,
      predicate,
      limit
    });
    return Result.ok({
      node: { type: displayType, key: normalizedKey, label: String(label || key || "").trim() },
      entryIds,
      total: entryIds.length
    });
  }

  return {
    findReportEntriesByConcept: measured("report_matches", findReportEntriesByConcept),
    getEntityGraph: measured("graph", getEntityGraph),
    getEntityRelations: measured("entity", getEntityRelations)
  };

  function measured(name, handler) {
    return metrics?.measure
      ? (options) => metrics.measure(name, () => handler(options))
      : handler;
  }
}

function relationRevision(relations = []) {
  const direct = relations.map((item) => [
    ...(item.assertionIds || [item.id]),
    item.sourceRevision || "",
    item.reviewStatus || "",
    item.lifecycleStatus || ""
  ].join(":"));
  return deterministicId("crv", direct.sort().join("|"));
}

function boundedInteger(value, fallback, minimum, maximum) {
  const number = Number.parseInt(value, 10);
  return Number.isInteger(number)
    ? Math.max(minimum, Math.min(number, maximum))
    : fallback;
}

module.exports = { REPORT_CONCEPT_PREDICATES, boundedInteger, createRelationQueryService, relationRevision };
