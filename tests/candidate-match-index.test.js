"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createCandidateMatchIndex } = require("../us-company/candidate-match-index.js");
const { mergeCandidates, canMergeCandidates } = require("../us-company/candidate-utils.js");
const { candidateMergeKeys } = require("../us-company/candidate-entity-identity-service.js");

test("match index preserves original order, checks current identities and discovers new aliases", () => {
  const rows = [["a"], ["b", "a"], ["c"]];
  const index = createCandidateMatchIndex(rows, row => row);
  assert.deepEqual(index.matchingRows(["c", "a", "b"]), rows);
  rows[0] = ["__proto__", "other"];
  index.record(0);
  const accepts = (left, right) => left.some(key => right.includes(key));
  assert.equal(index.findIndex(["a"], accepts), 1);
  assert.equal(index.findIndex(["__proto__"], accepts), 0);
  assert.equal(index.findIndex(["missing"], accepts), -1);
});

test("merge shortlist is equivalent to an exhaustive lookup for aliases, ids, funding and conflicting targets", () => {
  const base = { nameEn: "Aster AI", sourceUrl: "https://example.com/aster", fundingAmount: "$3M" };
  const variants = [base, { ...base, nameEn: "Aster" }, { ...base, nameEn: "X", aliases: ["Aster"] },
    { ...base, nameEn: "Y", companyAliases: ["Aster AI"] }, { ...base, nameEn: "Z", englishAliases: ["Aster"] },
    { ...base, nameEn: "Other" }, { ...base, sourceUrl: "https://example.org/different" },
    { ...base, linkedEntryId: "one" }, { ...base, linkedEntryId: "two" },
    { ...base, nameEn: "Different", existingCompanyId: "one" },
    { ...base, linkedEntryId: "one", publishedUsCompanyId: "two" }];
  for (const left of variants) {
    const rows = [left];
    const index = createCandidateMatchIndex(rows, candidateMergeKeys);
    for (const right of variants) {
      assert.equal(index.findIndex(right, canMergeCandidates), canMergeCandidates(left, right) ? 0 : -1);
    }
  }
});

test("unrelated historical candidates do not trigger quadratic identity comparison", () => {
  let nameReads = 0;
  const rows = Array.from({ length: 300 }, (_, i) => ({
    id: String(i), get nameEn() { nameReads++; return "Synthetic " + i; }, sourceUrl: "https://example.org/" + i
  }));
  assert.equal(mergeCandidates(rows, [], rows.length).length, rows.length);
  assert.ok(nameReads < rows.length * 40, "unexpected exhaustive scan: " + nameReads);
});
