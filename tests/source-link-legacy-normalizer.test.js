const test = require("node:test");
const assert = require("node:assert/strict");
const {
  SOURCE_LINK_CODES,
  normalizeSourceLinkBundle,
  normalizeUsedByIds,
  normalizeStringArray
} = require("../entry/source-link-legacy-normalizer.js");

test("source link legacy normalizer repairs entry and reverse links", () => {
  const result = normalizeSourceLinkBundle({
    entry: { id: "entry1", sourceIds: "src1" },
    sources: [
      { id: "src1", usedBy: "" },
      { id: "src2", usedBy: ["entry1"] }
    ]
  });

  assert.deepEqual(result.value.sourceIds, ["src1", "src2"]);
  assert.deepEqual(result.entryPatch.sourceIds, ["src1", "src2"]);
  assert.deepEqual(result.sourcePatches, [
    { sourceId: "src1", patch: { usedBy: ["entry1"] } }
  ]);
  assert.equal(result.repairs.some((repair) => repair.code === SOURCE_LINK_CODES.ENTRY_SOURCE_IDS_INVALID), true);
  assert.equal(result.repairs.some((repair) => repair.code === SOURCE_LINK_CODES.SOURCE_USED_BY_INVALID), true);
  assert.deepEqual(result.issues, []);
});

test("source link legacy normalizer blocks missing referenced sources", () => {
  const result = normalizeSourceLinkBundle({
    entry: { id: "entry1", sourceIds: ["missing"] },
    sources: []
  });

  assert.equal(result.issues[0].code, SOURCE_LINK_CODES.ENTRY_SOURCE_MISSING);
  assert.equal(result.issues[0].severity, "blocking");
});

test("source link legacy normalizer removes polluted usedBy values before patching", () => {
  const result = normalizeSourceLinkBundle({
    entry: { id: "person_1", sourceIds: ["src1"] },
    sources: [
      { id: "src1", usedBy: ["[object Object]", { id: "entry_1" }, "entry_1"] }
    ]
  });

  assert.deepEqual(result.sourcePatches, [
    { sourceId: "src1", patch: { usedBy: ["entry_1", "person_1"] } }
  ]);
  assert.equal(result.repairs.some((repair) => repair.code === SOURCE_LINK_CODES.SOURCE_USED_BY_POLLUTED), true);
  assert.deepEqual(result.issues, []);
});

test("normalizeStringArray trims, drops empty values and dedupes", () => {
  assert.deepEqual(normalizeStringArray([" a ", "", "a", "b"]), ["a", "b"]);
  assert.deepEqual(normalizeStringArray(" src1 "), ["src1"]);
});

test("normalizeUsedByIds keeps only simple string ids", () => {
  assert.deepEqual(normalizeUsedByIds([" entry_1 ", "person_1", "[object Object]", { id: "entry_2" }, "bad id"]), ["entry_1", "person_1"]);
});
