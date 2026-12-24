"use strict";

const { Result } = require("../shared/result.js");
const {
  createAssertion,
  createCanonicalNode,
  createConceptNode,
  createEvidence,
  normalizeKey
} = require("./relation-model.js");
const { createRelationCandidate } = require("./relation-candidate-model.js");
const { entryDisplayType } = require("./relation-entry-type.js");
const { contentRevision } = require("./relation-projection-service.js");

const PROJECTOR_KEY = "ai_relation_extraction_v1";
const EXTRACTOR_VERSION = "content_relation_v2";

function createRelationExtractionService({
  postgresWikiStore,
  repository,
  aiService,
  enabled = true,
  now = () => new Date().toISOString()
} = {}) {
  function isEnabled() {
    return Boolean(enabled && postgresWikiStore?.isEnabled?.() && aiService?.isEnabled?.());
  }

  async function extractEntry(entryId, options = {}) {
    const id = String(entryId || "").trim();
    if (!id) return Result.fail("entryId is required");
    if (!isEnabled()) return Result.ok({ skipped: true, reason: "relation-extractor-disabled", entryId: id });
    const entry = await postgresWikiStore.readEntryById(id);
    if (!entry) return Result.fail("Entry not found");
    const displayType = entryDisplayType(entry);
    if (!["report", "company"].includes(displayType)) {
      return Result.ok({ skipped: true, reason: "entry-type-not-extractable", entryId: id });
    }
    if (!String(entry.updatedAt || "").trim()) return Result.fail("Entry snapshot timestamp is missing");
    const material = buildExtractionMaterial(entry);
    const sourceRevision = contentRevision({
      extractorVersion: EXTRACTOR_VERSION,
      material
    });
    const extracted = await aiService.extractRelations(material, options);
    if (extracted.ok === false) return extracted;
    const candidates = await buildCandidates({
      entry,
      sourceRevision,
      relations: extracted.relations || [],
      model: extracted.model || "",
      actor: options.actor || "关系抽取 AI"
    });
    const retracted = await repository.retractStaleProjectionAssertions({
      relationExecution: options.relationExecution,
      ownerUpdatedAt: entry.updatedAt,
      ownerType: "wiki_entry",
      ownerId: entry.id,
      projectorKey: PROJECTOR_KEY,
      sourceRevision
    });
    if (retracted.ok === false) return retracted;
    const saved = await repository.saveCandidates(candidates, {
      relationExecution: options.relationExecution,
      ownerUpdatedAt: entry.updatedAt,
      ownerType: "wiki_entry",
      ownerId: entry.id,
      projectorKey: PROJECTOR_KEY,
      sourceRevision
    });
    if (saved.ok === false) return saved;
    const recorded = await repository.recordProjectionRun({
      relationExecution: options.relationExecution,
      ownerUpdatedAt: entry.updatedAt,
      ownerType: "wiki_entry",
      ownerId: entry.id,
      projectorKey: PROJECTOR_KEY,
      sourceRevision,
      projectedAt: now(),
      data: {
        extracted: extracted.relations?.length || 0,
        candidates: saved.saved || 0,
        extractorVersion: EXTRACTOR_VERSION,
        model: extracted.model || ""
      }
    });
    if (recorded.ok === false) return recorded;
    return Result.ok({
      entryId: entry.id,
      sourceRevision,
      extracted: extracted.relations?.length || 0,
      candidates: saved.saved || 0,
      candidateIds: saved.candidateIds || []
    });
  }

  async function buildCandidates({ entry, sourceRevision, relations, model, actor }) {
    const grouped = groupRelations(relations);
    const entityLabels = grouped
      .filter((item) => predicatesWithEntryObject().has(item.predicate))
      .map((item) => item.objectLabel);
    const entries = entityLabels.length
      ? await postgresWikiStore.readEntriesByNames(entityLabels)
      : [];
    const fundingLabels = grouped
      .filter((item) => item.predicate === "report_analyzes_funding_event")
      .map((item) => item.objectLabel);
    const fundingNodes = fundingLabels.length && repository?.readCanonicalNodesByLabels
      ? await repository.readCanonicalNodesByLabels({
          displayType: "funding_event",
          labels: fundingLabels,
          limit: fundingLabels.length * 5
        })
      : [];
    const entityIndexes = {
      company: buildExactEntryIndex(entries, "公司"),
      person: buildExactEntryIndex(entries, "人物"),
      funding_event: buildCanonicalNodeIndex(fundingNodes)
    };
    const subjectNode = createCanonicalNode({
      displayType: entryDisplayType(entry),
      canonicalRefType: "wiki_entry",
      canonicalRefId: entry.id,
      label: entry.title || entry.id
    });
    const candidates = [];
    for (const relation of grouped) {
      const resolution = resolveObjectNode(relation, entityIndexes, entry.id);
      const objectNode = resolution.node;
      if (!objectNode) {
        candidates.push(createRelationCandidate({
          ownerType: "wiki_entry",
          ownerId: entry.id,
          projectorKey: PROJECTOR_KEY,
          sourceRevision,
          predicate: relation.predicate,
          objectLabel: relation.objectLabel,
          proposedAssertion: null,
          resolutionCandidates: resolution.candidates,
          reason: resolution.candidates.length
            ? `${resolution.label}匹配到多个实体，需要人工实体核验`
            : `${resolution.label}未匹配到现有 canonical 实体`,
          createdBy: actor,
          data: {
            model,
            ownerUpdatedAt: entry.updatedAt || "",
            unresolved: true,
            evidence: relation.evidence
          }
        }));
        continue;
      }
      const assertion = createAssertion({
        subjectNodeId: subjectNode.id,
        predicate: relation.predicate,
        objectNodeId: objectNode.id,
        ownerType: "wiki_entry",
        ownerId: entry.id,
        projectorKey: PROJECTOR_KEY,
        sourceRevision,
        trustTier: "extracted",
        acceptanceMode: "pending_review",
        confidence: Math.max(...relation.evidence.map((item) => item.confidence)),
        extractorVersion: EXTRACTOR_VERSION,
        data: { objectLabel: relation.objectLabel, model }
      });
      const evidence = relation.evidence.map((item) => createEvidence({
        assertionId: assertion.id,
        evidenceType: "entry_section",
        entryId: entry.id,
        section: item.section,
        quote: item.quote,
        contentHash: contentRevision(item.quote),
        sourceStrength: "entry_content",
        data: { reason: item.reason || "" }
      }));
      candidates.push(createRelationCandidate({
        ownerType: "wiki_entry",
        ownerId: entry.id,
        projectorKey: PROJECTOR_KEY,
        sourceRevision,
        predicate: relation.predicate,
        objectLabel: relation.objectLabel,
        proposedAssertion: {
          nodes: [subjectNode, objectNode],
          assertion,
          evidence
        },
        reason: relation.evidence.map((item) => item.reason).filter(Boolean).join("；"),
        createdBy: actor,
        data: {
          model,
          ownerUpdatedAt: entry.updatedAt || "",
          evidenceCount: evidence.length
        }
      }));
    }
    return candidates;
  }

  return {
    extractorVersion: EXTRACTOR_VERSION,
    extractEntry,
    isEnabled
  };
}

function buildExtractionMaterial(entry = {}) {
  const sections = {};
  let remaining = 60_000;
  const sourceSections = {
    ...(entry.sections || {}),
    ...(entry.companyIntroData && typeof entry.companyIntroData === "object"
      ? { "公司结构化信息": entry.companyIntroData }
      : {})
  };
  for (const [rawTitle, rawBody] of Object.entries(sourceSections)) {
    const title = String(rawTitle || "").trim();
    const body = serializeMaterialBody(rawBody).slice(0, Math.min(12_000, remaining));
    if (!title || !body || remaining <= 0) continue;
    sections[title] = body;
    remaining -= body.length;
  }
  if (String(entry.companyIntro || "").trim()) {
    const body = String(entry.companyIntro).trim().slice(0, Math.min(12_000, remaining));
    if (body) sections["正文"] = body;
  }
  return {
    entryId: entry.id || "",
    title: entry.title || "",
    displayType: entryDisplayType(entry),
    updatedAt: entry.updatedAt || "",
    sections
  };
}

function groupRelations(relations = []) {
  const grouped = new Map();
  for (const relation of relations) {
    const key = `${relation.predicate}:${normalizeKey(relation.objectLabel)}`;
    if (!grouped.has(key)) grouped.set(key, {
      predicate: relation.predicate,
      objectLabel: relation.objectLabel,
      evidence: []
    });
    grouped.get(key).evidence.push(relation);
  }
  return Array.from(grouped.values());
}

function buildExactCompanyIndex(companies = []) {
  return buildExactEntryIndex(companies, "公司");
}

function buildExactEntryIndex(entries = [], entryType = "") {
  const index = new Map();
  for (const entry of entries.filter((item) => item?.type === entryType && item.id)) {
    for (const name of [
      entry.title,
      ...(entry.companyAliases || []),
      ...(entry.aliases || [])
    ]) {
      const key = normalizeKey(name);
      if (!key) continue;
      if (!index.has(key)) index.set(key, []);
      if (!index.get(key).some((item) => item.id === entry.id)) index.get(key).push(entry);
    }
  }
  return index;
}

function buildCanonicalNodeIndex(nodes = []) {
  const index = new Map();
  for (const node of Array.isArray(nodes) ? nodes : []) {
    const key = normalizeKey(node.normalizedKey || node.label);
    if (!key) continue;
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(node);
  }
  return index;
}

function resolveObjectNode(relation, entityIndexes, subjectEntryId = "") {
  if (predicatesWithCompanyObject().has(relation.predicate)) {
    const matches = (entityIndexes.company?.get(normalizeKey(relation.objectLabel)) || [])
      .filter((company) => relation.predicate === "report_mentions_company" || company.id !== subjectEntryId);
    if (matches.length !== 1) return unresolved(matches, "company", "公司", relation.objectLabel);
    return {
      node: createCanonicalNode({
        displayType: "company",
        canonicalRefType: "wiki_entry",
        canonicalRefId: matches[0].id,
        label: matches[0].title || relation.objectLabel
      }),
      candidates: []
    };
  }
  if (relation.predicate === "report_mentions_person") {
    const matches = entityIndexes.person?.get(normalizeKey(relation.objectLabel)) || [];
    if (matches.length !== 1) return unresolved(matches, "person", "人物", relation.objectLabel);
    return {
      node: createCanonicalNode({
        displayType: "person",
        canonicalRefType: "wiki_entry",
        canonicalRefId: matches[0].id,
        label: matches[0].title || relation.objectLabel
      }),
      candidates: [],
      label: "人物"
    };
  }
  if (relation.predicate === "report_analyzes_funding_event") {
    const matches = entityIndexes.funding_event?.get(normalizeKey(relation.objectLabel)) || [];
    if (matches.length !== 1) {
      return {
        node: null,
        candidates: matches.map((node) => ({
          refType: node.canonicalRefType,
          refId: node.canonicalRefId,
          label: node.label || relation.objectLabel,
          displayType: "funding_event"
        })),
        label: "融资事件"
      };
    }
    const match = matches[0];
    return {
      node: createCanonicalNode({
        displayType: "funding_event",
        canonicalRefType: match.canonicalRefType,
        canonicalRefId: match.canonicalRefId,
        label: match.label || relation.objectLabel,
        data: match.data || {}
      }),
      candidates: [],
      label: "融资事件"
    };
  }
  const displayType = {
    report_discusses_topic: "topic",
    report_mentions_technology: "technology",
    report_mentions_standard: "standard",
    company_uses_technology: "technology",
    company_offers_product: "product",
    company_targets_customer_segment: "customer_segment"
  }[relation.predicate];
  return {
    node: displayType ? createConceptNode({
      displayType,
      normalizedKey: relation.objectLabel,
      label: relation.objectLabel
    }) : null,
    candidates: []
  };
}

function unresolved(matches, displayType, label, fallbackLabel) {
  return {
    node: null,
    candidates: matches.map((entry) => ({
      refType: "wiki_entry",
      refId: entry.id,
      label: entry.title || fallbackLabel,
      displayType
    })),
    label
  };
}

function predicatesWithCompanyObject() {
  return COMPANY_OBJECT_PREDICATES;
}

function predicatesWithEntryObject() {
  return ENTRY_OBJECT_PREDICATES;
}

function serializeMaterialBody(value) {
  if (typeof value === "string") return value.trim();
  if (value && typeof value === "object") return JSON.stringify(value);
  return String(value || "").trim();
}

const COMPANY_OBJECT_PREDICATES = new Set([
  "report_mentions_company",
  "company_competes_with_company",
  "company_has_customer"
]);
const ENTRY_OBJECT_PREDICATES = new Set([
  ...COMPANY_OBJECT_PREDICATES,
  "report_mentions_person"
]);

module.exports = {
  EXTRACTOR_VERSION,
  PROJECTOR_KEY,
  buildExtractionMaterial,
  buildExactCompanyIndex,
  buildExactEntryIndex,
  createRelationExtractionService,
  groupRelations
};
