const assert = require("node:assert/strict");
const test = require("node:test");
const { resolvePersonCompanyEntity } = require("../person/services/person-company-entity-resolver.js");

test("person company entity resolver resolves current role against context company", () => {
  const result = resolvePersonCompanyEntity({
    factType: "current_role",
    value: {
      rawOrganization: "章鱼动力（SynapX）",
      canonicalOrganization: "章鱼动力",
      organizationType: "company",
      role: "创始人兼CEO",
      matchesContextCompany: true
    },
    contextCompanyNames: ["章鱼动力"]
  });

  assert.equal(result.accepted, true);
  assert.equal(result.value.resolvedCompanyName, "章鱼动力");
  assert.equal(result.value.organization, "章鱼动力");
  assert.equal(result.value.entityResolutionStatus, "resolved");
});

test("person company entity resolver rejects unresolved alias as current company", () => {
  const result = resolvePersonCompanyEntity({
    factType: "current_role",
    value: {
      rawOrganization: "SynapX",
      canonicalOrganization: "SynapX",
      organizationType: "alias",
      role: "创始人兼CEO",
      matchesContextCompany: false
    },
    contextCompanyNames: ["章鱼动力"]
  });

  assert.equal(result.accepted, false);
  assert.equal(result.reason, "unresolved_current_company");
  assert.equal(result.value.entityResolutionStatus, "rejected");
});

test("person company entity resolver rejects headline organization", () => {
  const result = resolvePersonCompanyEntity({
    factType: "current_role",
    value: {
      rawOrganization: "章鱼动力提出世界模型三阶段演进路线",
      canonicalOrganization: "",
      organizationType: "headline",
      role: "创始人兼CEO"
    },
    contextCompanyNames: ["章鱼动力"]
  });

  assert.equal(result.accepted, false);
  assert.equal(result.reason, "organization_type_headline");
});

test("person company entity resolver does not resolve long headline by company substring", () => {
  const result = resolvePersonCompanyEntity({
    factType: "current_role",
    value: {
      organization: "章鱼动力提出世界模型三阶段演进路线",
      role: "创始人兼CEO"
    },
    contextCompanyNames: ["章鱼动力"]
  });

  assert.equal(result.accepted, false);
  assert.equal(result.reason, "unresolved_current_company");
});

test("person company entity resolver does not confuse a domain brand with a prefix company", () => {
  const result = resolvePersonCompanyEntity({
    factType: "current_role",
    value: {
      organization: "Super.com",
      role: "CEO"
    },
    contextCompanyNames: ["SuperPlane"]
  });

  assert.equal(result.accepted, false);
  assert.equal(result.reason, "unresolved_current_company");
});
