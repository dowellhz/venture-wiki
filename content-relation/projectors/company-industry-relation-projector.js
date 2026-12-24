"use strict";

const {
  createAssertion,
  createCanonicalNode,
  createConceptNode,
  createEvidence
} = require("../relation-model.js");
const {
  readStructuredIndustryCategories
} = require("../structured-industry-category-reader.js");

const PROJECTOR_KEY = "company_industry_v1";

function projectCompanyIndustryRelations(company = {}, options = {}) {
  if (company?.type !== "公司" || !company.id) return emptyProjection();
  const companyNode = createCanonicalNode({
    displayType: "company",
    canonicalRefType: "wiki_entry",
    canonicalRefId: company.id,
    label: company.title || company.id,
    data: { status: company.status || "" }
  });
  const nodes = [companyNode];
  const assertions = [];
  const evidence = [];
  for (const category of readStructuredIndustryCategories(company)) {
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
      subjectNodeId: companyNode.id,
      predicate: "company_classified_as_industry",
      objectNodeId: industryNode.id,
      ownerType: "wiki_entry",
      ownerId: company.id,
      projectorKey: PROJECTOR_KEY,
      sourceRevision: options.sourceRevision || "",
      scopeKey: category.key,
      data: { category }
    });
    nodes.push(industryNode);
    assertions.push(assertion);
    evidence.push(createEvidence({
      assertionId: assertion.id,
      evidenceType: "domain_record",
      entryId: company.id,
      section: "投资领域",
      data: { path: category.path }
    }));
  }
  return { projectorKey: PROJECTOR_KEY, nodes, assertions, evidence };
}

function emptyProjection() {
  return { projectorKey: PROJECTOR_KEY, nodes: [], assertions: [], evidence: [] };
}

module.exports = {
  PROJECTOR_KEY,
  projectCompanyIndustryRelations,
  readStructuredCategories: readStructuredIndustryCategories
};
