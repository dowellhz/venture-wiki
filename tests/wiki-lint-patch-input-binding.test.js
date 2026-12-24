const test = require("node:test");
const assert = require("node:assert/strict");
const { createPatchInputBinding, validatePatchInputBinding } = require("../quality/wiki-lint-patch-input-binding.js");
const { applyLintPatchToState } = require("../quality/wiki-lint-patch-applier.js");

function fixture() {
  const entry = { id: "e", title: "公司", summary: "原摘要", sourceIds: ["s1", "s2"],
    sections: { CEO: "A".repeat(900) }, companyIntroData: { basicInfo: { CEO: "A" } } };
  return { entry, patch: { targetId: "e", inputBinding: createPatchInputBinding(entry, { sources: [{ text: "证据" }] }),
    operations: [{ op: "set", path: "summary", after: "新摘要" }] } };
}

test("generation binding refuses stale set and append before any mutation, including clipped-away content", () => {
  for (const mutate of [e => { e.summary = "新版本"; }, e => { e.sections.CEO += "B"; },
    e => { e.sourceIds.push("s3"); }, e => { e.companyIntroData.basicInfo.CEO = "B"; },
    e => { e.title = "另一公司"; }]) {
    for (const op of ["set", "append"]) {
      const { entry, patch } = fixture();
      patch.operations[0].op = op;
      mutate(entry);
      const before = structuredClone(entry);
      const result = applyLintPatchToState({ entries: [entry] }, patch);
      assert.equal(result.code, "LINT_REPAIR_GENERATION_CONFLICT");
      assert.equal(result.changed, false);
      assert.deepEqual(entry, before);
    }
  }
});

test("binding ignores presentation revision and key order but rejects unknown or missing binding", () => {
  const { entry, patch } = fixture();
  const current = { ...entry, sourceIds: ["s2", "s1"], updatedAt: "later", entryRevision: 4, lintContentHash: "scan" };
  assert.equal(validatePatchInputBinding(current, patch, { required: true }).ok, true);
  assert.equal(applyLintPatchToState({ entries: [current] }, patch).changed, true);
  for (const binding of [undefined, {}, { ...patch.inputBinding, version: 999 }]) {
    assert.equal(validatePatchInputBinding(entry, { ...patch, inputBinding: binding }, { required: true }).code, "LINT_REPAIR_BINDING_REQUIRED");
  }
});

test("unchanged entry cannot apply a patch after its source content changes or disappears", () => {
  const entry = { id: "e", summary: "original", sourceIds: ["s"] };
  const source = { id: "s", parsedText: "evidence", lintContentHash: "old hash" };
  const patch = { targetId: "e", inputBinding: createPatchInputBinding(entry, {}, [source]),
    operations: [{ op: "set", path: "summary", after: "new" }] };
  for (const sources of [[], [{ ...source, parsedText: "changed" }]]) {
    assert.equal(applyLintPatchToState({ entries: [entry], sources }, patch).code, "LINT_SOURCE_INPUT_CONFLICT");
    assert.equal(entry.summary, "original");
  }
  assert.equal(applyLintPatchToState({ entries: [entry], sources: [source] }, patch).ok, true);
  assert.equal(entry.summary, "new");
});
