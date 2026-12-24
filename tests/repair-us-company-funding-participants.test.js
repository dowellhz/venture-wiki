"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  parseArgs,
  selectTargets,
  summarizeResult
} = require("../scripts/repair-us-company-funding-participants.js");

test("US funding participant repair command is dry-run and bounded by default", () => {
  const options = parseArgs(["--name", "Fish Audio"]);
  assert.equal(options.execute, false);
  assert.equal(options.limit, 20);
  assert.deepEqual(options.names, ["Fish Audio"]);
  assert.throws(() => parseArgs(["--all", "--execute", "--expected-commit", "a".repeat(40)]), /explicit/);
  assert.throws(() => parseArgs(["--id", "fish", "--execute"]), /expected-commit/);
});

test("US funding participant repair command selects overseas companies by id or any stored name", () => {
  const companies = [
    { id: "fish", title: "Fish Audio" },
    { id: "rsi", title: "Recursive Superintelligence", nameEn: "Recursive Superintelligence Inc." }
  ];
  assert.deepEqual(
    selectTargets(companies, parseArgs(["--name", "Recursive Superintelligence Inc."])).map((item) => item.id),
    ["rsi"]
  );
  assert.deepEqual(selectTargets(companies, parseArgs(["--id", "fish"])).map((item) => item.id), ["fish"]);
});

test("US funding participant repair command preserves review observability in summaries", () => {
  assert.deepEqual(summarizeResult({ id: "fish", title: "Fish Audio" }, {
    ok: true,
    status: "blocked",
    written: false,
    reviewStatus: "partial",
    unresolvedEventIds: ["fish_seed"]
  }), {
    id: "fish",
    title: "Fish Audio",
    ok: true,
    status: "blocked",
    written: false,
    reviewStatus: "partial",
    reviewedEventIds: [],
    unresolvedEventIds: ["fish_seed"],
    beforeRevision: "",
    afterRevision: "",
    versionId: "",
    error: ""
  });
});
