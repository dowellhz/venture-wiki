"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createAssertion,
  createCanonicalNode,
  createConceptNode,
  createEvidence
} = require("../content-relation/relation-model.js");
const { validateAssertion } = require("../content-relation/relation-predicate-registry.js");
const { transitionRelationCandidate } = require("../content-relation/relation-candidate-state-machine.js");

test("content relation model creates stable canonical and concept nodes", () => {
  const companyA = createCanonicalNode({
    displayType: "company",
    canonicalRefType: "wiki_entry",
    canonicalRefId: "company_1",
    label: "测试公司"
  });
  const companyB = createCanonicalNode({
    displayType: "company",
    canonicalRefType: "wiki_entry",
    canonicalRefId: "company_1",
    label: "测试公司新名称"
  });
  const industry = createConceptNode({
    displayType: "industry",
    normalizedKey: "AI 与智能化:具身智能",
    label: "具身智能"
  });

  assert.equal(companyA.id, companyB.id);
  assert.equal(companyA.canonicalRefId, "company_1");
  assert.equal(industry.canonicalRefType, "");
  assert.equal(industry.normalizedKey, "ai 与智能化:具身智能");
});

test("content relation predicate registry validates knowledge node directions", () => {
  const company = createCanonicalNode({
    displayType: "company",
    canonicalRefType: "wiki_entry",
    canonicalRefId: "company_1",
    label: "测试公司"
  });
  const industry = createConceptNode({
    displayType: "industry",
    normalizedKey: "具身智能",
    label: "具身智能"
  });
  const assertion = createAssertion({
    subjectNodeId: company.id,
    predicate: "company_classified_as_industry",
    objectNodeId: industry.id,
    ownerType: "wiki_entry",
    ownerId: "company_1",
    projectorKey: "company_industry_v1",
    sourceRevision: "rev_1"
  });
  const evidence = createEvidence({ assertionId: assertion.id, sourceId: "source_1", entryId: "company_1" });
  const result = validateAssertion(assertion, new Map([[company.id, company], [industry.id, industry]]));

  assert.equal(result.ok, true);
  assert.equal(evidence.assertionId, assertion.id);
  assert.equal(assertion.acceptanceMode, "auto_accepted");
});

test("content relation registry rejects sources and radar candidates as relation nodes", () => {
  const report = createCanonicalNode({
    displayType: "report",
    canonicalRefType: "wiki_entry",
    canonicalRefId: "report_1",
    label: "报告"
  });
  const radarCompany = createCanonicalNode({
    displayType: "company",
    canonicalRefType: "radar_candidate",
    canonicalRefId: "candidate_1",
    label: "雷达候选"
  });
  const assertion = createAssertion({
    subjectNodeId: report.id,
    predicate: "report_mentions_company",
    objectNodeId: radarCompany.id,
    ownerType: "wiki_entry",
    ownerId: "report_1",
    projectorKey: "ai_relation_extraction_v1",
    sourceRevision: "rev_1",
    trustTier: "extracted"
  });

  const result = validateAssertion(assertion, new Map([
    [report.id, report],
    [radarCompany.id, radarCompany]
  ]));

  assert.equal(result.ok, false);
  assert.match(result.error, /sources and radar candidates/);
});

test("content relation registry accepts a curated person company association", () => {
  const person = createCanonicalNode({
    displayType: "person",
    canonicalRefType: "wiki_entry",
    canonicalRefId: "person_1",
    label: "人物"
  });
  const company = createCanonicalNode({
    displayType: "company",
    canonicalRefType: "wiki_entry",
    canonicalRefId: "company_1",
    label: "公司"
  });
  const assertion = createAssertion({
    subjectNodeId: person.id,
    predicate: "person_associated_with_company",
    objectNodeId: company.id,
    ownerType: "wiki_entry",
    ownerId: "person_1",
    projectorKey: "person_company_v1",
    sourceRevision: "rev_1"
  });

  assert.equal(validateAssertion(assertion, new Map([
    [person.id, person],
    [company.id, company]
  ])).ok, true);
});

test("relation candidate state machine only permits explicit transitions", () => {
  const confirmed = transitionRelationCandidate({ id: "candidate_1", status: "pending" }, "confirm", {
    actor: "reviewer",
    at: "2026-07-16T00:00:00.000Z"
  });
  const invalid = transitionRelationCandidate(confirmed, "reject");

  assert.equal(confirmed.ok, true);
  assert.equal(confirmed.status, "confirmed");
  assert.equal(confirmed.reviewedBy, "reviewer");
  assert.equal(invalid.ok, false);
});
