const test = require("node:test");
const assert = require("node:assert/strict");
const { sourceRecordVersion, validateSourceVersions, checkSourceVersions } = require("../shared/source-record-version.js");

test("source versions ignore lint projections but detect content and evidence changes", () => {
  const source = { id: "s", parsedText: "evidence", pages: [{ quote: "full quote" }] };
  const version = sourceRecordVersion(source);
  assert.equal(sourceRecordVersion({ ...source, lintContentHash: "old", lintSourceVersion: "old" }), version);
  assert.notEqual(sourceRecordVersion({ ...source, parsedText: "new evidence", lintSourceVersion: version }), version);
  assert.equal(checkSourceVersions([{ id: "s", version }], [source]).ok, true);
  assert.equal(checkSourceVersions([{ id: "s", version }], []).code, "LINT_SOURCE_INPUT_CONFLICT");
  assert.equal(checkSourceVersions([{ id: "s", version }], [{ ...source, pages: [] }]).code, "LINT_SOURCE_INPUT_CONFLICT");
});

test("duplicate equal dependencies coalesce, conflicting and malformed versions fail closed", () => {
  const item = { id: "s", version: "a".repeat(64) };
  assert.deepEqual(validateSourceVersions([item, item]).sourceVersions, [item]);
  assert.equal(validateSourceVersions([item, { ...item, version: "b".repeat(64) }]).code, "LINT_SOURCE_INPUT_CONFLICT");
  for (const value of [undefined, {}, [null], [{ id: "", version: item.version }], [{ id: "s", version: "invalid" }]]) {
    assert.equal(validateSourceVersions(value).code, "LINT_SOURCE_VERSION_REQUIRED");
  }
});
