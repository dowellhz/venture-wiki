"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  legacyCompanyNames,
  resolveLegacyPersonCompanyRelations
} = require("../content-relation/person-company-legacy-relation-resolver.js");

test("legacy person company resolver restores an exact current role relation", () => {
  const person = {
    id: "person_1",
    type: "人物",
    sections: {
      关联公司: "川土微",
      当前任职: "川土微 · CEO、董事长 · 当前任职"
    }
  };
  const relations = resolveLegacyPersonCompanyRelations(person, [{
    id: "company_1",
    type: "公司",
    title: "川土微"
  }]);

  assert.deepEqual(legacyCompanyNames(person), ["川土微"]);
  assert.equal(relations.length, 1);
  assert.equal(relations[0].companyEntryId, "company_1");
  assert.equal(relations[0].role, "CEO、董事长");
  assert.equal(relations[0].relationType, "current_role");
});

test("legacy person company resolver keeps an exact association without inventing a role", () => {
  const relations = resolveLegacyPersonCompanyRelations({
    type: "人物",
    sections: { 关联公司: "测试科技" }
  }, [{
    id: "company_1",
    type: "公司",
    title: "测试科技"
  }]);

  assert.equal(relations[0].relationType, "legacy_association");
  assert.equal(relations[0].role, "");
});

test("legacy person company resolver fails closed for ambiguous or missing matches", () => {
  const person = { type: "人物", sections: { 关联公司: "同名公司、未知公司" } };
  const relations = resolveLegacyPersonCompanyRelations(person, [{
    id: "company_1",
    type: "公司",
    title: "同名公司"
  }, {
    id: "company_2",
    type: "公司",
    title: "另一主体",
    aliases: ["同名公司"]
  }]);

  assert.deepEqual(relations, []);
});
