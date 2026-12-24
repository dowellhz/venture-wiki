const test = require("node:test");
const assert = require("node:assert/strict");
const {
  stripAnyCitations,
  stripSourceCitations,
  matchSourceCitations,
  normalizeSourceCitation,
  normalizeSourceCitations,
  protectSourceCitations,
  restoreProtectedSourceCitations,
  hasSameSourceCitations
} = require("../text/citation-utils.js");

test("citation utils strip source research and claim citations by role", () => {
  assert.equal(stripAnyCitations("融资完成 [S1] 竞争对手 [R2] 证据 [C3]"), "融资完成  竞争对手  证据 ");
  assert.equal(stripSourceCitations("融资完成 [S1] 竞争对手 [R2] 证据 [C3]"), "融资完成 竞争对手 证据 [C3]");
});

test("citation utils protect and verify source citations across translation", () => {
  const original = "Acme raised funding [S1] and expanded operations [R2].";
  const protectedInput = protectSourceCitations(original);
  assert.equal(protectedInput.text, "Acme raised funding ⟦EW_CITATION_0_S1⟧ and expanded operations ⟦EW_CITATION_1_R2⟧.");
  const restored = restoreProtectedSourceCitations("Acme完成融资 ⟦EW_CITATION_0_S1⟧，并扩大运营 ⟦EW_CITATION_1_R2⟧。", protectedInput.citations);
  assert.equal(restored, "Acme完成融资 [S1]，并扩大运营 [R2]。");
  assert.equal(hasSameSourceCitations(original, restored), true);
  assert.equal(hasSameSourceCitations(original, "Acme完成融资 [S1]。"), false);
});

test("citation utils normalize research citations to source labels", () => {
  assert.deepEqual(matchSourceCitations("来自 [R2] 和 [S1]，不是 [C3]"), ["[R2]", "[S1]"]);
  assert.equal(normalizeSourceCitation("[R2]"), "[S2]");
  assert.equal(normalizeSourceCitation("[S1]"), "[S1]");
  assert.equal(normalizeSourceCitation("[C3]"), "");
  assert.deepEqual(normalizeSourceCitations(["[R2]", "[S2]", "[S1]", "[C3]"]), ["[S2]", "[S1]"]);
});
