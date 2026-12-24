"use strict";

const {
  createAssertion,
  createCanonicalNode,
  createEvidence
} = require("../relation-model.js");
const {
  resolveProjectionEligibleEquityInvestors
} = require("../../us-company/funding/funding-equity-investor-projection-service.js");

const PROJECTOR_KEY = "us_company_funding_v1";

function projectUsCompanyFundingRelations(company = {}, canonicalEvents = [], options = {}) {
  const companyId = String(company.id || company.usCompanyId || "").trim();
  const sourceRevision = String(options.sourceRevision || "").trim();
  if (!companyId) return emptyProjection();
  const companyNode = createCanonicalNode({
    displayType: "company",
    canonicalRefType: "us_company",
    canonicalRefId: companyId,
    label: company.title || company.nameEn || company.companyName || companyId,
    data: { region: "overseas" }
  });
  const nodes = [companyNode];
  const assertions = [];
  const evidence = [];
  for (const event of Array.isArray(canonicalEvents) ? canonicalEvents : []) {
    if (!isProjectionEligibleEvent(event)) continue;
    const eventNode = createCanonicalNode({
      displayType: "funding_event",
      canonicalRefType: "us_funding_event",
      canonicalRefId: event.id,
      label: fundingEventLabel(event, companyNode.label),
      data: fundingEventData(event, companyId)
    });
    nodes.push(eventNode);
    const fundingAssertion = createAssertion({
      subjectNodeId: companyNode.id,
      predicate: "company_raised_funding",
      objectNodeId: eventNode.id,
      ownerType: "us_company",
      ownerId: companyId,
      projectorKey: PROJECTOR_KEY,
      sourceRevision,
      scopeKey: event.id,
      trustTier: "authoritative",
      acceptanceMode: "auto_accepted",
      confidence: eventConfidence(event),
      data: { eventId: event.id }
    });
    assertions.push(fundingAssertion);
    evidence.push(...eventEvidence(fundingAssertion.id, event, companyId));
    const investorProjection = resolveProjectionEligibleEquityInvestors(event);
    if (!investorProjection.projectionEligible) continue;
    for (const investor of investorProjection.investors) {
      if (!investor?.id || !investor?.name) continue;
      const investorNode = createCanonicalNode({
        displayType: "investor",
        canonicalRefType: "us_investor",
        canonicalRefId: investor.id,
        label: investor.name,
        data: {
          entityType: investor.entityType || "unknown",
          normalizedName: investor.normalizedName || ""
        }
      });
      nodes.push(investorNode);
      const investorAssertion = createAssertion({
        subjectNodeId: eventNode.id,
        predicate: "funding_event_has_investor",
        objectNodeId: investorNode.id,
        ownerType: "us_company",
        ownerId: companyId,
        projectorKey: PROJECTOR_KEY,
        sourceRevision,
        scopeKey: `${event.id}:${investor.id}`,
        trustTier: "authoritative",
        acceptanceMode: "auto_accepted",
        confidence: Number(investorProjection.fieldEvidence.confidence || eventConfidence(event)),
        data: {
          eventId: event.id,
          role: investor.role || "",
          evidenceField: investorProjection.fieldKey
        }
      });
      assertions.push(investorAssertion);
      evidence.push(...fieldEvidence(investorAssertion.id, investorProjection.fieldEvidence, {
        companyId,
        eventId: event.id,
        investorId: investor.id,
        evidenceField: investorProjection.fieldKey
      }));
    }
  }
  return {
    projectorKey: PROJECTOR_KEY,
    nodes: dedupeById(nodes),
    assertions,
    evidence
  };
}

function isProjectionEligibleEvent(event = {}) {
  return Object.values(event.fieldEvidence || {}).some((item) => item?.projectionEligible === true);
}

function eventEvidence(assertionId, event, companyId) {
  const eligible = Object.entries(event.fieldEvidence || {})
    .filter(([, item]) => item?.projectionEligible === true);
  const refs = eligible.flatMap(([, item]) => item.sourceRefs || []);
  const evidence = refs.map((ref) => evidenceFromRef(assertionId, ref, {
    companyId,
    eventId: event.id
  }));
  return evidence.length ? dedupeById(evidence) : [createEvidence({
    assertionId,
    evidenceType: "domain_record",
    data: { companyId, eventId: event.id, table: "wiki_us_company_funding_events" }
  })];
}

function fieldEvidence(assertionId, field, data) {
  const evidence = (field.sourceRefs || []).map((ref) => evidenceFromRef(assertionId, ref, data));
  return evidence.length ? dedupeById(evidence) : [createEvidence({
    assertionId,
    evidenceType: "domain_record",
    data: { ...data, claimId: field.claimId || "", table: "wiki_us_company_funding_events" }
  })];
}

function evidenceFromRef(assertionId, ref = {}, data = {}) {
  return createEvidence({
    assertionId,
    evidenceType: ref.sourceId ? "source_record" : "external_url",
    sourceId: ref.sourceId || "",
    url: ref.url || "",
    quote: ref.quote || "",
    sourceStrength: ref.sourceTrust || ref.sourceType || "",
    data: { ...data, title: ref.title || "", evidenceId: ref.evidenceId || "" }
  });
}

function fundingEventLabel(event = {}, companyLabel = "") {
  return [companyLabel, event.date, event.round, event.amount].filter(Boolean).join(" · ")
    || event.id
    || "融资事件";
}

function fundingEventData(event, companyId) {
  return {
    companyId,
    date: event.date || "",
    round: event.round || "",
    amount: event.amount || "",
    valuation: event.valuation || "",
    transactionQualifier: event.transactionQualifier || ""
  };
}

function eventConfidence(event = {}) {
  const values = Object.values(event.fieldEvidence || {})
    .filter((item) => item?.projectionEligible === true)
    .map((item) => Number(item.confidence))
    .filter(Number.isFinite);
  return values.length ? Math.max(...values) : 1;
}

function dedupeById(items) {
  const seen = new Set();
  return items.filter((item) => {
    if (!item?.id || seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

function emptyProjection() {
  return { projectorKey: PROJECTOR_KEY, nodes: [], assertions: [], evidence: [] };
}

module.exports = {
  PROJECTOR_KEY,
  isProjectionEligibleEvent,
  projectUsCompanyFundingRelations
};
