"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createUsCompanyIdentityProjectionService
} = require("../identity/us-company-identity-projection-service.js");

test("published overseas company projection registers English and Chinese aliases", async () => {
  const registrations = [];
  const service = createUsCompanyIdentityProjectionService({
    registerIdentity: async (payload) => {
      registrations.push(payload);
      return { ok: true, identityId: payload.identity.identityId };
    },
    now: () => "2026-10-05T00:00:00.000Z"
  });

  const result = await service.projectPublishedUsCompany({
    companyId: "us_1",
    company: {
      nameEn: "Acme, Inc.",
      nameZh: "艾克米",
      aliases: ["Acme AI"],
      website: "https://www.acme.example/products",
      country: "United States"
    }
  });

  assert.equal(result.ok, true);
  assert.equal(registrations[0].identity.canonicalResourceType, "us_company");
  assert.equal(registrations[0].identity.canonicalResourceId, "us_1");
  assert.equal(registrations[0].identity.canonicalKey, "acme");
  assert.deepEqual(registrations[0].aliases.map((alias) => alias.aliasText), [
    "Acme, Inc.",
    "艾克米",
    "Acme AI"
  ]);
  assert.deepEqual(registrations[0].identifiers.map((identifier) => [
    identifier.identifierType,
    identifier.identifierKey
  ]), [["website_domain", "acme.example"]]);
});

test("published overseas company projection rejects incomplete canonical identity", async () => {
  const service = createUsCompanyIdentityProjectionService({
    registerIdentity: async () => assert.fail("invalid identity must not be registered")
  });

  const result = await service.projectPublishedUsCompany({ companyId: "us_1", company: {} });

  assert.equal(result.ok, false);
});
