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

const PROJECTOR_KEY = "report_industry_v1";

function projectReportIndustryRelations(entry = {}, options = {}) {
  if (entryDisplayType(entry) !== "report" || !entry.id) return emptyProjection();
  const reportNode = createCanonicalNode({
    displayType: "report",
    canonicalRefType: "wiki_entry",
    canonicalRefId: entry.id,
    label: entry.title || entry.id
  });
  const nodes = [reportNode];
  const assertions = [];
  const evidence = [];
  for (const category of readStructuredIndustryCategories(entry)) {
    if (!category.taxonomyId) continue;
    const label = category.level2 || category.level1;
    const industryNode = createConceptNode({
      displayType: "industry",
      normalizedKey: category.key,
      label,
      data: {
        level1: category.level1,
        level2: category.level2,
        taxonomyId: category.taxonomyId
      }
    });
    const assertion = createAssertion({
      subjectNodeId: reportNode.id,
      predicate: "report_covers_industry",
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
        sourceSubtype: entry.researchTemplate || "research_report"
      }
    });
    nodes.push(industryNode);
    assertions.push(assertion);
    evidence.push(createEvidence({
      assertionId: assertion.id,
      evidenceType: "domain_record",
      entryId: entry.id,
      section: "行业分类",
      data: { path: category.path, taxonomyId: category.taxonomyId }
    }));
  }
  return { projectorKey: PROJECTOR_KEY, nodes, assertions, evidence };
}

function emptyProjection() {
  return { projectorKey: PROJECTOR_KEY, nodes: [], assertions: [], evidence: [] };
}

module.exports = {
  PROJECTOR_KEY,
  projectReportIndustryRelations
};
