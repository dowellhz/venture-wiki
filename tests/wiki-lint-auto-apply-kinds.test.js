"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  defaultAutoApplyKinds,
  resolveAutoApplyKinds
} = require("../shared/wiki-lint-auto-apply-kinds.js");

const LEGACY_DEFAULTS = [
  "clean_source_text",
  "rebuild_citations",
  "rebuild_company_intro",
  "expire_pending_source"
];

test("lint auto-apply kinds upgrade the stored legacy default without changing custom choices", () => {
  assert.deepEqual(resolveAutoApplyKinds(LEGACY_DEFAULTS), defaultAutoApplyKinds());
  assert.equal(resolveAutoApplyKinds(LEGACY_DEFAULTS).includes("normalize_section_punctuation"), true);
  assert.deepEqual(resolveAutoApplyKinds(["rebuild_citations"]), ["rebuild_citations"]);
  assert.deepEqual(resolveAutoApplyKinds(["unknown_kind"]), []);
  assert.deepEqual(resolveAutoApplyKinds([]), []);
});
