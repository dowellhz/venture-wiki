"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createEntryIdentityProjectionService
} = require("../identity/entry-identity-projection-service.js");

test("published company projection registers canonical identity and every stored alias", async () => {
  let registered = null;
  const service = createEntryIdentityProjectionService({
    readEntry: async () => ({
      id: "company_1",
      title: "北京市星辰科技有限公司",
      type: "公司",
      status: "已发布",
      entryRevision: 4,
      unifiedSocialCreditCode: "91310000-ABC123",
      companyAliases: ["星辰科技", "Star Tech"]
    }),
    registerIdentity: async (payload) => { registered = payload; return { ok: true }; },
    now: () => "2026-10-05T00:00:00Z"
  });

  const result = await service.projectPublishedEntry({ entryId: "company_1" });

  assert.equal(result.ok, true);
  assert.equal(registered.identity.canonicalResourceId, "company_1");
  assert.equal(registered.identity.scopeKey, "cn:entry:company_1");
  assert.deepEqual(registered.aliases.map((alias) => alias.aliasText), [
    "北京市星辰科技有限公司",
    "星辰科技",
    "Star Tech"
  ]);
  assert.deepEqual(registered.identifiers.map((identifier) => [
    identifier.identifierType,
    identifier.identifierKey,
    identifier.scopeKey
  ]), [["cn_unified_social_credit_code", "91310000ABC123", "cn"]]);
});

test("identity projection skips non-entity content", async () => {
  const service = createEntryIdentityProjectionService({
    readEntry: async () => ({ id: "industry_1", type: "行业", title: "机器人行业" }),
    registerIdentity: async () => { throw new Error("must not register industry content"); }
  });

  const result = await service.projectPublishedEntry({ entryId: "industry_1" });

  assert.equal(result.ok, true);
  assert.equal(result.skipped, true);
});

test("published person projection follows identity registration with relationship projection", async () => {
  const calls = [];
  const service = createEntryIdentityProjectionService({
    readEntry: async () => ({
      id: "person_1",
      title: "张伟",
      type: "人物",
      status: "已发布",
      entryRevision: 2,
      personProfile: { companyRelations: [{ companyEntryId: "company_1" }] }
    }),
    registerIdentity: async () => ({ ok: true, identityId: "identity_person_legacy" }),
    projectPersonCompanyRelationships: async (payload) => {
      calls.push(payload);
      return { ok: true, projected: 1 };
    },
    now: () => "2026-10-05T00:00:00Z"
  });

  const result = await service.projectPublishedEntry({ entryId: "person_1" });

  assert.equal(result.ok, true);
  assert.equal(result.relationshipProjection.projected, 1);
  assert.equal(calls[0].personIdentityId, "identity_person_legacy");
  assert.equal(calls[0].entry.id, "person_1");
});
