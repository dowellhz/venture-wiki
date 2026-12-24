"use strict";

const {
  createAssertion,
  createCanonicalNode,
  createConceptNode,
  createEvidence
} = require("../relation-model.js");
const { entryDisplayType } = require("../relation-entry-type.js");
const {
  readStructuredIndustryCategories
} = require("../structured-industry-category-reader.js");

const PROJECTOR_KEY = "weekly_financing_v1";

function projectWeeklyFinancingRelations(entry = {}, options = {}) {
  if (entryDisplayType(entry) !== "brief"
    || entry.researchTemplate !== "weekly_financing"
    || !entry.id) {
    return emptyProjection();
  }
  const briefNode = createCanonicalNode({
    displayType: "brief",
    canonicalRefType: "wiki_entry",
    canonicalRefId: entry.id,
    label: entry.title || entry.id
  });
  const nodes = [briefNode];
  const assertions = [];
  const evidence = [];
  for (const group of groupEventsByCompany(entry.weeklyFinancing?.events)) {
    const companyNode = createCanonicalNode({
      displayType: "company",
      canonicalRefType: group.companyRefType,
      canonicalRefId: group.companyRefId,
      label: group.companyName || group.companyRefId
    });
    const assertion = createAssertion({
      subjectNodeId: briefNode.id,
      predicate: "brief_covers_company",
      objectNodeId: companyNode.id,
      ownerType: "wiki_entry",
      ownerId: entry.id,
      projectorKey: PROJECTOR_KEY,
      sourceRevision: options.sourceRevision || "",
      trustTier: "authoritative",
      acceptanceMode: "auto_accepted",
      confidence: 1,
      scopeKey: `${group.companyRefType}:${group.companyRefId}`,
      data: {
        companyRefType: group.companyRefType,
        companyRefId: group.companyRefId,
        eventIds: group.events.map((item) => item.eventId).filter(Boolean),
        digestId: entry.weeklyFinancing?.digestId || "",
        sourceSubtype: "weekly_financing"
      }
    });
    nodes.push(companyNode);
    assertions.push(assertion);
    evidence.push(...group.events.map((event) => createEvidence({
      assertionId: assertion.id,
      evidenceType: "domain_record",
      entryId: entry.id,
      section: "weeklyFinancing.events",
      url: event.sourceUrls?.[0] || "",
      data: {
        eventId: event.eventId || "",
        region: event.region || "",
        path: "weeklyFinancing.events"
      }
    })));
  }
  for (const group of groupEventsByFundingEvent(entry.weeklyFinancing?.events)) {
    const fundingEventNode = createCanonicalNode({
      displayType: "funding_event",
      canonicalRefType: group.fundingEventRefType,
      canonicalRefId: group.fundingEventRefId,
      label: group.label || group.fundingEventRefId
    });
    const assertion = createAssertion({
      subjectNodeId: briefNode.id,
      predicate: "brief_summarizes_funding_event",
      objectNodeId: fundingEventNode.id,
      ownerType: "wiki_entry",
      ownerId: entry.id,
      projectorKey: PROJECTOR_KEY,
      sourceRevision: options.sourceRevision || "",
      trustTier: "authoritative",
      acceptanceMode: "auto_accepted",
      confidence: 1,
      scopeKey: `${group.fundingEventRefType}:${group.fundingEventRefId}`,
      data: {
        fundingEventRefType: group.fundingEventRefType,
        fundingEventRefId: group.fundingEventRefId,
        eventIds: group.events.map((item) => item.eventId).filter(Boolean),
        digestId: entry.weeklyFinancing?.digestId || "",
        sourceSubtype: "weekly_financing"
      }
    });
    nodes.push(fundingEventNode);
    assertions.push(assertion);
    evidence.push(...group.events.map((event) => createEvidence({
      assertionId: assertion.id,
      evidenceType: "domain_record",
      entryId: entry.id,
      section: "weeklyFinancing.events",
      url: event.sourceUrls?.[0] || "",
      data: {
        eventId: event.eventId || "",
        path: "weeklyFinancing.events"
      }
    })));
  }
  for (const category of groupEventIndustryCategories(entry.weeklyFinancing?.events)) {
    const industryNode = createConceptNode({
      displayType: "industry",
      normalizedKey: category.key,
      label: category.level2 || category.level1,
      data: {
        level1: category.level1,
        level2: category.level2,
        taxonomyId: category.taxonomyId
      }
    });
    const assertion = createAssertion({
      subjectNodeId: briefNode.id,
      predicate: "brief_covers_industry",
      objectNodeId: industryNode.id,
      ownerType: "wiki_entry",
      ownerId: entry.id,
      projectorKey: PROJECTOR_KEY,
      sourceRevision: options.sourceRevision || "",
      trustTier: "authoritative",
      acceptanceMode: "auto_accepted",
      confidence: 1,
      scopeKey: category.key,
      data: {
        category,
        sourceSubtype: "weekly_financing"
      }
    });
    nodes.push(industryNode);
    assertions.push(assertion);
    evidence.push(createEvidence({
      assertionId: assertion.id,
      evidenceType: "domain_record",
      entryId: entry.id,
      section: "weeklyFinancing.events.industryCategories",
      data: {
        taxonomyId: category.taxonomyId,
        path: category.path
      }
    }));
  }
  return {
    projectorKey: PROJECTOR_KEY,
    nodes: dedupeNodes(nodes),
    assertions,
    evidence
  };
}

function groupEventsByCompany(events = []) {
  const groups = new Map();
  for (const event of Array.isArray(events) ? events : []) {
    const companyRefType = String(event?.companyRefType || "").trim();
    const companyRefId = String(event?.companyRefId || "").trim();
    if (!["wiki_entry", "us_company"].includes(companyRefType) || !companyRefId) continue;
    const key = `${companyRefType}:${companyRefId}`;
    const group = groups.get(key) || {
      companyRefType,
      companyRefId,
      companyName: String(event.companyName || "").trim(),
      events: []
    };
    group.events.push(event);
    if (!group.companyName) group.companyName = String(event.companyName || "").trim();
    groups.set(key, group);
  }
  return Array.from(groups.values());
}

function groupEventsByFundingEvent(events = []) {
  const groups = new Map();
  for (const event of Array.isArray(events) ? events : []) {
    const fundingEventRefType = String(event?.fundingEventRefType || "").trim();
    const fundingEventRefId = String(event?.fundingEventRefId || "").trim();
    if (fundingEventRefType !== "us_funding_event" || !fundingEventRefId) continue;
    const key = `${fundingEventRefType}:${fundingEventRefId}`;
    const group = groups.get(key) || {
      fundingEventRefType,
      fundingEventRefId,
      label: [
        String(event.companyName || "").trim(),
        String(event.fundingRound || "").trim()
      ].filter(Boolean).join(" "),
      events: []
    };
    group.events.push(event);
    groups.set(key, group);
  }
  return Array.from(groups.values());
}

function groupEventIndustryCategories(events = []) {
  const byKey = new Map();
  for (const event of Array.isArray(events) ? events : []) {
    for (const category of readStructuredIndustryCategories({
      industryCategories: event?.industryCategories
    })) {
      if (!category.taxonomyId || byKey.has(category.key)) continue;
      byKey.set(category.key, category);
    }
  }
  return Array.from(byKey.values());
}

function dedupeNodes(nodes = []) {
  return Array.from(new Map(nodes.map((node) => [node.id, node])).values());
}

function emptyProjection() {
  return { projectorKey: PROJECTOR_KEY, nodes: [], assertions: [], evidence: [] };
}

module.exports = {
  PROJECTOR_KEY,
  groupEventsByCompany,
  groupEventIndustryCategories,
  groupEventsByFundingEvent,
  projectWeeklyFinancingRelations
};
