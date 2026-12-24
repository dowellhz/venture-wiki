"use strict";

const {
  createAssertion,
  createCanonicalNode,
  createEvidence
} = require("../relation-model.js");
const { entryDisplayType } = require("../relation-entry-type.js");

const PROJECTOR_KEY = "prospectus_report_company_v1";

function projectProspectusReportCompanyRelations(entry = {}, company = null, options = {}) {
  const companyEntryId = String(
    entry.researchPlan?.companyEntryId
    || entry.data?.companyEntryId
    || ""
  ).trim();
  if (entryDisplayType(entry) !== "report"
    || entry.researchTemplate !== "prospectus_analysis"
    || !companyEntryId
    || company?.id !== companyEntryId
    || company?.type !== "公司") {
    return emptyProjection();
  }
  const reportNode = createCanonicalNode({
    displayType: "report",
    canonicalRefType: "wiki_entry",
    canonicalRefId: entry.id,
    label: entry.title || entry.id
  });
  const companyNode = createCanonicalNode({
    displayType: "company",
    canonicalRefType: "wiki_entry",
    canonicalRefId: company.id,
    label: company.title || company.id,
    data: { status: company.status || "" }
  });
  const assertion = createAssertion({
    subjectNodeId: reportNode.id,
    predicate: "report_profiles_company",
    objectNodeId: companyNode.id,
    ownerType: "wiki_entry",
    ownerId: entry.id,
    projectorKey: PROJECTOR_KEY,
    sourceRevision: options.sourceRevision || "",
    trustTier: "authoritative",
    acceptanceMode: "auto_accepted",
    confidence: 1,
    data: {
      companyEntryId: company.id,
      prospectusId: entry.researchPlan?.prospectusId || entry.data?.prospectusId || "",
      sourceSubtype: "prospectus_analysis"
    }
  });
  return {
    projectorKey: PROJECTOR_KEY,
    nodes: [reportNode, companyNode],
    assertions: [assertion],
    evidence: [createEvidence({
      assertionId: assertion.id,
      evidenceType: "domain_record",
      entryId: entry.id,
      section: "researchPlan.companyEntryId",
      data: {
        companyEntryId: company.id,
        path: entry.researchPlan?.companyEntryId
          ? "researchPlan.companyEntryId"
          : "data.companyEntryId"
      }
    })]
  };
}

function emptyProjection() {
  return { projectorKey: PROJECTOR_KEY, nodes: [], assertions: [], evidence: [] };
}

module.exports = {
  PROJECTOR_KEY,
  projectProspectusReportCompanyRelations
};
