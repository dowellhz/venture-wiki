"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  mergePersonRoles,
  normalizePersonRole,
  normalizePersonRoles
} = require("../person/person-role-normalizer.js");

test("person role normalizer canonicalizes bilingual founder CEO titles", () => {
  assert.equal(normalizePersonRole("Co-Founder & CEO"), "联合创始人兼 CEO");
  assert.equal(normalizePersonRole("Founder and CEO"), "创始人兼 CEO");
  assert.equal(normalizePersonRole("首席执行官"), "CEO");
});

test("person role normalizer removes semantically covered duplicate roles", () => {
  assert.deepEqual(
    normalizePersonRoles("CEO、创始人兼CEO、法定代表人"),
    ["创始人兼 CEO", "法定代表人"]
  );
  assert.equal(mergePersonRoles("CEO", "联合创始人"), "联合创始人兼 CEO");
  assert.equal(mergePersonRoles("CEO", "董事长"), "CEO、董事长");
});
