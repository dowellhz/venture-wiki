"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createEntityAlias,
  createEntityExternalIdentifier,
  createEntityIdentity,
  createEntityResolutionDecision
} = require("../identity/entity-identity.js");

test("entity identity reuses authoritative company and person name normalizers", () => {
  const company = createEntityIdentity({
    entityType: "company",
    name: "北京市星辰科技有限公司",
    scopeKey: "cn:91310000TEST",
    canonicalResourceType: "wiki_entry",
    canonicalResourceId: "company_1",
    now: "2026-10-05T00:00:00Z"
  });
  const person = createEntityIdentity({
    entityType: "person",
    name: "Dr. Jane Doe, Ph.D.",
    scopeKey: "resource:person_1",
    canonicalResourceType: "wiki_entry",
    canonicalResourceId: "person_1",
    now: "2026-10-05T00:00:00Z"
  });

  assert.equal(company.canonicalKey, "星辰");
  assert.equal(person.canonicalKey, "janedoe");
  assert.notEqual(company.identityId, person.identityId);
});

test("investor organizations use a distinct stable identity type", () => {
  const organization = createEntityIdentity({
    entityType: "organization",
    name: "Sequoia Capital",
    scopeKey: "resource:investor:investor_1",
    canonicalResourceType: "investor_entity",
    canonicalResourceId: "investor_1",
    now: "2026-10-05T00:00:00Z"
  });

  assert.equal(organization.entityType, "organization");
  assert.equal(organization.canonicalKey, "sequoia capital");
  assert.equal(organization.canonicalResourceId, "investor_1");
});

test("entity aliases remain identity-scoped so ambiguous names can return multiple candidates", () => {
  const first = createEntityAlias({
    identityId: "identity_1",
    entityType: "person",
    alias: "张伟",
    sourceType: "published_entry",
    confidence: 0.9
  });
  const second = createEntityAlias({
    identityId: "identity_2",
    entityType: "person",
    alias: "张伟",
    sourceType: "published_entry",
    confidence: 0.9
  });

  assert.equal(first.aliasKey, second.aliasKey);
  assert.notEqual(first.aliasId, second.aliasId);
});

test("resolution decisions preserve changed outcomes for one subject revision", () => {
  const input = {
    subjectType: "radar-overseas-candidate",
    subjectId: "candidate_1",
    subjectRevision: "source-revision-3",
    policyVersion: "identity-policy-v1",
    confidence: 0.82,
    evidence: { sourceIds: ["source_1"] },
    decidedAt: "2026-10-05T00:00:00Z"
  };
  const review = createEntityResolutionDecision({ ...input, outcome: "manual_review", reason: "ambiguous alias" });
  const matched = createEntityResolutionDecision({ ...input, outcome: "matched", identityId: "identity_1", reason: "human confirmed" });

  assert.notEqual(review.decisionFingerprint, matched.decisionFingerprint);
  assert.notEqual(review.decisionId, matched.decisionId);
});

test("entity external identifiers normalize strong ids and website domains deterministically", () => {
  const registration = createEntityExternalIdentifier({
    identityId: "identity_1",
    entityType: "company",
    identifierType: "registration_number",
    identifierValue: " ab-12 34 ",
    scopeKey: "us"
  });
  const website = createEntityExternalIdentifier({
    identityId: "identity_1",
    entityType: "company",
    identifierType: "website_domain",
    identifierValue: "https://www.Acme.example/about"
  });

  assert.equal(registration.identifierKey, "AB1234");
  assert.equal(website.identifierKey, "acme.example");
});

test("entity identity id remains stable when the canonical name changes", () => {
  const before = createEntityIdentity({
    entityType: "company",
    name: "星辰科技",
    scopeKey: "cn:entry:company_1",
    canonicalResourceType: "wiki_entry",
    canonicalResourceId: "company_1"
  });
  const after = createEntityIdentity({
    entityType: "company",
    name: "星河智能科技",
    scopeKey: "cn:entry:company_1",
    canonicalResourceType: "wiki_entry",
    canonicalResourceId: "company_1"
  });

  assert.equal(after.identityId, before.identityId);
  assert.notEqual(after.canonicalKey, before.canonicalKey);
});
