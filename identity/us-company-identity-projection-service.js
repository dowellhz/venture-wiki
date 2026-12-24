"use strict";

const { Result } = require("../shared/result.js");
const {
  createEntityAlias,
  createEntityExternalIdentifier,
  createEntityIdentity
} = require("./entity-identity.js");
const {
  collectCompanyIdentifiers
} = require("./entity-external-identifier-service.js");

function createUsCompanyIdentityProjectionService({
  registerIdentity,
  now = () => new Date().toISOString()
} = {}) {
  if (typeof registerIdentity !== "function") throw new Error("registerIdentity is required");

  async function projectPublishedUsCompany({ companyId, company = {} } = {}) {
    const id = String(companyId || company.id || "").trim();
    const name = String(company.nameEn || company.title || company.companyName || "").trim();
    if (!id || !name) return Result.fail("published US company identity requires id and name");
    const scopeKey = `overseas:company:${id}`;
    const identity = createEntityIdentity({
      entityType: "company",
      name,
      scopeKey,
      canonicalResourceType: "us_company",
      canonicalResourceId: id,
      data: {
        status: company.status || "published",
        country: company.country || company.headquartersCountry || ""
      },
      now: now()
    });
    const aliases = collectUsCompanyAliases(company, name).map((alias) => createEntityAlias({
      identityId: identity.identityId,
      entityType: "company",
      alias,
      scopeKey,
      locale: /[\u3400-\u9fff]/u.test(alias) ? "zh-CN" : "en",
      sourceType: "published_us_company",
      confidence: alias === name ? 1 : 0.9,
      evidence: { companyId: id }
    }));
    const identifiers = collectCompanyIdentifiers(company, {
      defaultRegistrationScope: "overseas"
    }).map((identifier) => (
      createEntityExternalIdentifier({
        identityId: identity.identityId,
        entityType: "company",
        identifierType: identifier.type,
        identifierValue: identifier.value,
        scopeKey: identifier.scopeKey,
        confidence: 1,
        evidence: { companyId: id }
      })
    ));
    return registerIdentity({ identity, aliases, identifiers });
  }

  return Object.freeze({ projectPublishedUsCompany });
}

function collectUsCompanyAliases(company = {}, canonicalName = "") {
  return Array.from(new Set([
    canonicalName,
    company.title,
    company.nameEn,
    company.nameZh,
    company.companyName,
    ...(company.aliases || []),
    ...(company.companyAliases || [])
  ].map((value) => String(value || "").trim()).filter(Boolean)));
}

module.exports = {
  collectUsCompanyAliases,
  createUsCompanyIdentityProjectionService
};
