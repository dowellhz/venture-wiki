"use strict";

const {
  createAssertion,
  createCanonicalNode,
  createEvidence
} = require("../relation-model.js");
const { entryDisplayType } = require("../relation-entry-type.js");

const PROJECTOR_KEY = "paper_report_v1";

function projectPaperReportRelations(entry = {}, paper = null, options = {}) {
  const paperId = String(
    entry.researchPlan?.paperId
    || entry.data?.paperId
    || paper?.id
    || ""
  ).trim();
  if (entryDisplayType(entry) !== "report"
    || entry.researchTemplate !== "paper_analysis"
    || !paperId
    || !paper?.id) {
    return emptyProjection();
  }
  const reportNode = createCanonicalNode({
    displayType: "report",
    canonicalRefType: "wiki_entry",
    canonicalRefId: entry.id,
    label: entry.title || entry.id
  });
  const paperNode = createCanonicalNode({
    displayType: "paper",
    canonicalRefType: "industry_paper",
    canonicalRefId: paper.id,
    label: paper.title || entry.researchPlan?.paperMetadata?.title || paper.id,
    data: {
      doi: paper.doi || "",
      arxivId: paper.arxivId || "",
      publicationYear: paper.publicationYear || ""
    }
  });
  const assertion = createAssertion({
    subjectNodeId: reportNode.id,
    predicate: "report_analyzes_paper",
    objectNodeId: paperNode.id,
    ownerType: "wiki_entry",
    ownerId: entry.id,
    projectorKey: PROJECTOR_KEY,
    sourceRevision: options.sourceRevision || "",
    trustTier: "authoritative",
    acceptanceMode: "auto_accepted",
    confidence: 1,
    data: { paperId: paper.id }
  });
  return {
    projectorKey: PROJECTOR_KEY,
    nodes: [reportNode, paperNode],
    assertions: [assertion],
    evidence: [createEvidence({
      assertionId: assertion.id,
      evidenceType: "domain_record",
      entryId: entry.id,
      data: { paperId: paper.id, table: "wiki_industry_papers" }
    })]
  };
}

function emptyProjection() {
  return { projectorKey: PROJECTOR_KEY, nodes: [], assertions: [], evidence: [] };
}

module.exports = {
  PROJECTOR_KEY,
  projectPaperReportRelations
};
